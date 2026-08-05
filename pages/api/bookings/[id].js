import SeatBooking from '../../../models/SeatBooking'
import MovieTiming from '../../../models/MovieTiming'
import connectDB from '../../../src/lib/connectDB'
import { withAuth, canActOnUser } from '../../../src/lib/apiAuth'
import { buildShowInterval } from '../../../src/lib/scheduling.mjs'
import { sendMail, emailLayout } from '../../../src/lib/mailer'
import { sanitizeRichText } from '../../../src/lib/sanitize'

/** Cancellation closes this many minutes before the show starts. */
const CANCELLATION_CUTOFF_MINUTES = 60

const handler = async (req, res) => {
  switch (req.method) {
    case 'GET':
      return getBooking(req, res)
    case 'DELETE':
      return cancelBooking(req, res)
    default:
      res.setHeader('Allow', ['GET', 'DELETE'])
      return res.status(405).json({ message: `Method ${req.method} Not Allowed` })
  }
}

/** Load a booking only if the caller owns it (or is an administrator). */
const findOwnedBooking = async (req, populate = false) => {
  const query = SeatBooking.findById(req.query.id)
  if (populate) {
    query
      .populate('movie', 'title description image genre duration certificate')
      .populate('movieTiming')
  }

  const booking = await query
  if (!booking) return null
  if (!canActOnUser(req.user, booking.user)) return null
  return booking
}

const getBooking = async (req, res) => {
  try {
    await connectDB()

    const booking = await findOwnedBooking(req, true)
    if (!booking) {
      return res.status(404).json({ message: 'Booking not found.' })
    }

    // BookingConfirmation renders the movie description with dangerouslySetInnerHTML.
    const payload = booking.toObject()
    if (payload.movie?.description) {
      payload.movie.description = sanitizeRichText(payload.movie.description)
    }

    return res.status(200).json({ booking: payload })
  } catch (error) {
    console.error('Error fetching booking:', error.message)
    return res.status(500).json({ message: 'Internal server error.' })
  }
}

const cancelBooking = async (req, res) => {
  try {
    await connectDB()

    // Ownership is enforced here; the previous implementation deleted any booking id
    // supplied by any caller, with no authentication at all.
    const booking = await findOwnedBooking(req, true)
    if (!booking) {
      return res.status(404).json({ message: 'Booking not found' })
    }

    const timing = booking.movieTiming
    if (timing?.date && timing?.time) {
      // The 60-minute cutoff was previously enforced only by hiding the button in the UI.
      let minutesUntilShow
      try {
        const { start } = buildShowInterval(timing.date, timing.time, 1)
        minutesUntilShow = start.diff(new Date(), 'minutes')
      } catch {
        minutesUntilShow = null
      }

      if (minutesUntilShow !== null && minutesUntilShow < CANCELLATION_CUTOFF_MINUTES) {
        return res.status(400).json({
          message: `Bookings cannot be cancelled less than ${CANCELLATION_CUTOFF_MINUTES} minutes before the show.`
        })
      }
    }

    if (timing?._id) {
      await MovieTiming.updateOne(
        { _id: timing._id },
        { $pull: { seatsBooked: { $in: booking.seatNumbers } } }
      )
    }

    await SeatBooking.deleteOne({ _id: booking._id })

    await sendMail({
      to: req.user.email,
      subject: `Booking Cancellation for ${booking.movie?.title ?? 'your show'}`,
      html: emailLayout(
        'Booking Cancellation',
        `<p style="color:#555;font-size:16px;line-height:1.6;">
           Your booking has been cancelled and the seats released.
         </p>
         <p><strong>Booking ID:</strong> ${booking._id}</p>
         <p><strong>Seats:</strong> ${booking.seatNumbers.join(', ')}</p>`
      )
    })

    return res.status(200).json({ message: 'Booking canceled successfully' })
  } catch (error) {
    console.error('Error during booking cancellation:', error.message)
    return res.status(500).json({
      message: 'An error occurred while canceling the booking.'
    })
  }
}

export default withAuth(handler)
