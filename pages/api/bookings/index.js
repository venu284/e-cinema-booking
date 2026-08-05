import Movie from '../../../models/Movie'
import MovieTiming from '../../../models/MovieTiming'
import Card from '../../../models/PaymentCard'
import SeatBooking from '../../../models/SeatBooking'
import connectDB from '../../../src/lib/connectDB'
import seatLayout from '../../../src/lib/config/seatLayout'
import { withAuth } from '../../../src/lib/apiAuth'
import { resolveDiscountRate } from '../../../src/lib/promotions'
import { serializeCard } from '../../../src/lib/cards'
import { sendMail, emailLayout } from '../../../src/lib/mailer'

const VALID_SEATS = new Set(seatLayout.map(s => s.trim().toUpperCase()))

const handler = async (req, res) => {
  switch (req.method) {
    case 'GET':
      return searchSeatBooking(req, res)
    case 'POST':
      return createSeatBooking(req, res)
    default:
      res.setHeader('Allow', ['GET', 'POST'])
      return res.status(405).json({ message: 'Method not allowed' })
  }
}

const searchSeatBooking = async (req, res) => {
  try {
    await connectDB()

    // Scoped to the session owner; `userId` is no longer read from the query string.
    const bookings = await SeatBooking.find({ user: req.user._id })
      .populate('movie', 'title genre duration image certificate description')
      .populate('movieTiming', 'date time')
      .sort({ createdAt: -1 })
      .lean()

    if (bookings.length === 0) {
      return res.status(404).json({ message: 'No bookings found', bookings: [] })
    }

    return res.status(200).json({ bookings })
  } catch (error) {
    console.error('Error fetching bookings:', error.message)
    return res.status(500).json({ message: 'Internal Server Error' })
  }
}

const createSeatBooking = async (req, res) => {
  let claimedTiming = null
  let normalizedSeatNumbers = []

  try {
    await connectDB()

    const {
      seatNumbers,
      movieId,
      date,
      time,
      tickets = {},
      promotionCode,
      paymentCardId
    } = req.body ?? {}

    // ---- validate request ------------------------------------------------
    if (!Array.isArray(seatNumbers) || seatNumbers.length === 0) {
      return res.status(400).json({ message: 'No seats selected.' })
    }

    normalizedSeatNumbers = [
      ...new Set(seatNumbers.map(s => String(s).trim().toUpperCase()))
    ]

    if (normalizedSeatNumbers.length !== seatNumbers.length) {
      return res.status(400).json({ message: 'Duplicate seats selected.' })
    }

    const unknownSeat = normalizedSeatNumbers.find(s => !VALID_SEATS.has(s))
    if (unknownSeat) {
      return res.status(400).json({ message: `Unknown seat: ${unknownSeat}` })
    }

    if (!movieId || !date || !time) {
      return res.status(400).json({ message: 'Invalid movie timing information.' })
    }

    const adult = Number(tickets.adult ?? 0)
    const child = Number(tickets.child ?? 0)
    const senior = Number(tickets.senior ?? 0)

    if ([adult, child, senior].some(n => !Number.isInteger(n) || n < 0)) {
      return res.status(400).json({ message: 'Invalid ticket counts.' })
    }

    if (adult + child + senior !== normalizedSeatNumbers.length) {
      return res.status(400).json({
        message: 'Ticket count must match the number of selected seats.'
      })
    }

    // ---- verify the card belongs to this user ----------------------------
    const paymentCard = await Card.findOne({
      _id: paymentCardId,
      user: req.user._id
    })
    if (!paymentCard) {
      return res.status(400).json({ message: 'Invalid payment card.' })
    }

    const movie = await Movie.findById(movieId).lean()
    if (!movie) {
      return res.status(404).json({ message: 'Movie not found.' })
    }

    // ---- price server-side ----------------------------------------------
    // The client previously supplied totalPrice and the server stored it verbatim, so a
    // crafted request could book any number of seats for any amount.
    const prices = movie.ticketPrices ?? {}
    const totalPriceBeforeDiscount =
      adult * Number(prices.adult ?? 0) +
      child * Number(prices.child ?? 0) +
      senior * Number(prices.senior ?? 0)

    const { discountRate, appliedCode } = await resolveDiscountRate(
      promotionCode,
      movieId
    )
    const discountAmount = round2(
      (totalPriceBeforeDiscount * discountRate) / 100
    )
    const totalPrice = round2(totalPriceBeforeDiscount - discountAmount)

    // ---- atomically claim the seats --------------------------------------
    const dateObject = new Date(date)

    // A booking may only target a showtime an administrator actually scheduled. The
    // previous implementation created the timing on demand, which both invented showings
    // that were never on the schedule and produced records with no showroom (a required
    // field). Upserting here would also have raced: without a unique index two concurrent
    // first-bookings could each insert their own timing document and each claim the same
    // seat on it.
    const scheduled = await MovieTiming.findOne({
      movie: movieId,
      date: dateObject,
      time
    }).lean()

    if (!scheduled) {
      return res
        .status(404)
        .json({ message: 'That showtime is not available.' })
    }

    // Claim seats with a single conditional update. The guard and the write are evaluated
    // atomically by MongoDB on one document, so of two racing requests for the same seat
    // exactly one succeeds.
    claimedTiming = await MovieTiming.findOneAndUpdate(
      {
        movie: movieId,
        date: dateObject,
        time,
        seatsBooked: { $nin: normalizedSeatNumbers }
      },
      { $addToSet: { seatsBooked: { $each: normalizedSeatNumbers } } },
      { new: true }
    )

    if (!claimedTiming) {
      const current = await MovieTiming.findOne({
        movie: movieId,
        date: dateObject,
        time
      }).lean()

      const taken = (current?.seatsBooked ?? []).filter(s =>
        normalizedSeatNumbers.includes(s)
      )

      return res.status(409).json({
        message: `The following seats are already booked: ${taken.join(', ')}`
      })
    }

    // ---- persist the booking ---------------------------------------------
    const seatBooking = await new SeatBooking({
      seatNumbers: normalizedSeatNumbers,
      user: req.user._id,
      movie: movieId,
      card: paymentCard._id,
      movieTiming: claimedTiming._id,
      bookingDate: new Date(),
      paymentStatus: 'Paid',
      adultTickets: adult,
      childTickets: child,
      seniorTickets: senior,
      totalPriceBeforeDiscount,
      discountAmount,
      totalPrice,
      promotionCode: appliedCode
    }).save()

    // Seats are claimed; from here a failure must not leave them stranded.
    claimedTiming = null

    await sendBookingEmail({
      to: req.user.email,
      movie,
      timing: { date: dateObject, time },
      booking: seatBooking,
      card: serializeCard(paymentCard)
    })

    return res.status(200).json({
      message: 'Booking successful.',
      seatBooking
    })
  } catch (error) {
    // Compensating release: if the booking write failed after seats were claimed, hand
    // them back rather than leaving them permanently unavailable.
    if (claimedTiming) {
      try {
        await MovieTiming.updateOne(
          { _id: claimedTiming._id },
          { $pull: { seatsBooked: { $in: normalizedSeatNumbers } } }
        )
      } catch (releaseError) {
        console.error('Failed to release claimed seats:', releaseError.message)
      }
    }

    console.error('Error creating booking:', error.message)
    return res.status(500).json({ message: 'Internal server error.' })
  }
}

const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100

const sendBookingEmail = async ({ to, movie, timing, booking, card }) => {
  const ticketRows = [
    ['Adult', booking.adultTickets],
    ['Child', booking.childTickets],
    ['Senior', booking.seniorTickets]
  ]
    .filter(([, count]) => count > 0)
    .map(([label, count]) => `<li>${label}: ${count}</li>`)
    .join('')

  await sendMail({
    to,
    subject: `Booking Confirmation for ${movie.title} - Enjoy the Show!`,
    html: emailLayout(
      'Booking Confirmation',
      `<h3 style="color:#555;">${movie.title}</h3>
       <p><strong>Showtime:</strong> ${new Date(timing.date).toLocaleDateString()} at ${timing.time}</p>
       <p><strong>Booking ID:</strong> ${booking._id}</p>
       <p><strong>Seats:</strong> ${booking.seatNumbers.join(', ')}</p>
       <ul style="margin-left:20px;">${ticketRows}</ul>
       <hr style="border-top:1px solid #ddd;margin:20px 0;" />
       ${
         booking.discountAmount > 0
           ? `<p><strong>Subtotal:</strong> $${booking.totalPriceBeforeDiscount.toFixed(2)}</p>
              <p><strong>Discount:</strong> -$${booking.discountAmount.toFixed(2)}</p>`
           : ''
       }
       <p><strong>Total Paid:</strong> $${booking.totalPrice.toFixed(2)}</p>
       <p><strong>Card:</strong> ${card?.maskedNumber ?? ''}</p>`
    )
  })
}

export default withAuth(handler, { verified: true })
