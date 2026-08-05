import Review from '../../../models/Review'
import SeatBooking from '../../../models/SeatBooking'
import connectDB from '../../../src/lib/connectDB'
import { withAuth, getSessionUser } from '../../../src/lib/apiAuth'
import { stripHtml } from '../../../src/lib/sanitize'

export default async function handler (req, res) {
  switch (req.method) {
    case 'GET':
      return searchReviews(req, res)
    case 'POST':
      return withAuth(createReview, { verified: true })(req, res)
    default:
      res.setHeader('Allow', ['GET', 'POST'])
      return res.status(405).json({ message: 'Method not allowed' })
  }
}

const searchReviews = async (req, res) => {
  try {
    await connectDB()

    const { userId, movieId } = req.query

    let filter = null
    if (movieId) {
      filter = { movie: movieId }
    } else if (userId) {
      // Reviews by a specific user are only listable by that user or an administrator.
      const sessionUser = await getSessionUser(req)
      const permitted =
        sessionUser &&
        (sessionUser.category === 'admin' ||
          String(sessionUser._id) === String(userId))

      if (!permitted) {
        return res.status(403).json({ message: 'Not permitted' })
      }
      filter = { user: userId }
    }

    if (!filter) {
      return res
        .status(400)
        .json({ message: 'movieId or userId is required', reviews: [] })
    }

    const reviews = await Review.find(filter)
      .populate('user', 'firstName lastName image')
      .sort({ createdAt: -1 })
      .lean()

    return res.status(200).json({ message: 'Reviews Found', reviews })
  } catch (error) {
    console.error('Error fetching reviews:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}

/**
 * Create a review.
 *
 * SECURITY: the previous implementation saved `req.body` wholesale, including the `user`
 * field, so anyone could post unlimited reviews attributed to any account. The author is
 * now the session user, the rating is bounds-checked, the comment is stripped of markup,
 * and a user may review a given movie only once and only if they actually booked it.
 */
const createReview = async (req, res) => {
  try {
    await connectDB()

    const { movie, rating, comment } = req.body ?? {}

    if (!movie) {
      return res.status(400).json({ message: 'movie is required' })
    }

    const numericRating = Number(rating)
    if (!Number.isFinite(numericRating) || numericRating < 0 || numericRating > 5) {
      return res.status(400).json({ message: 'Rating must be between 0 and 5' })
    }

    const hasBooked = await SeatBooking.exists({
      user: req.user._id,
      movie
    })
    if (!hasBooked) {
      return res
        .status(403)
        .json({ message: 'You can only review a movie you have booked' })
    }

    const alreadyReviewed = await Review.exists({
      user: req.user._id,
      movie
    })
    if (alreadyReviewed) {
      return res
        .status(409)
        .json({ message: 'You have already reviewed this movie' })
    }

    const review = await new Review({
      user: req.user._id,
      movie,
      rating: numericRating,
      comment: stripHtml(comment)
    }).save()

    return res.status(200).json({ message: 'Success! Review Created', review })
  } catch (error) {
    console.error('Error creating review:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}
