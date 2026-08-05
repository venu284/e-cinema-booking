import connectDB from '../../../src/lib/connectDB.js'
import Movie from '../../../models/Movie.js'
import MovieTiming from '../../../models/MovieTiming.js'
import SeatBooking from '../../../models/SeatBooking.js'
import Review from '../../../models/Review.js'
import { findSchedulingConflict } from '../../../src/lib/scheduling.mjs'
import { withAdmin } from '../../../src/lib/apiAuth'
import { sanitizeRichText } from '../../../src/lib/sanitize'

export default async function handler (req, res) {
  switch (req.method) {
    case 'GET':
      return searchMovie(req, res)
    case 'POST':
      return withAdmin(createMovie)(req, res)
    case 'PUT':
      return withAdmin(updateMovie)(req, res)
    case 'DELETE':
      return withAdmin(deleteMovie)(req, res)
    default:
      res.setHeader('Allow', ['GET', 'POST', 'PUT', 'DELETE'])
      return res.status(405).json({ message: 'Method not allowed' })
  }
}

const searchMovie = async (req, res) => {
  try {
    await connectDB()

    const { id } = req.query
    const movie = await Movie.findById(id).lean()

    if (!movie) {
      return res.status(404).json({ message: 'Movie not found' })
    }

    const movieTimings = await MovieTiming.find({ movie: id }).lean()

    // Defence in depth: descriptions are sanitized on write, but records created before
    // that was enforced are re-sanitized here, since the client renders this HTML with
    // dangerouslySetInnerHTML.
    res.status(200).json({
      ...movie,
      description: sanitizeRichText(movie.description),
      movieTimings
    })
  } catch (error) {
    res.status(500).json({ message: error.message })
  }
}

/**
 * Resolve the requested timings plus every timing already scheduled in the affected
 * showrooms, then run the conflict check.
 *
 * `excludeMovieId` omits the movie being edited from the existing set, so updating a movie
 * does not conflict with its own current showtimes.
 */
const assertNoSchedulingConflict = async (
  movieTimings,
  durationMinutes,
  title,
  session,
  excludeMovieId = null
) => {
  const showroomIds = [...new Set(movieTimings.map(t => String(t.showroom)))]

  const query = { showroom: { $in: showroomIds } }
  if (excludeMovieId) query.movie = { $ne: excludeMovieId }

  const existingTimings = await MovieTiming.find(query)
    .populate('movie', 'title duration')
    .session(session)
    .lean()

  const existing = existingTimings
    .filter(timing => timing.movie)
    .map(timing => ({
      date: timing.date,
      time: timing.time,
      showroom: timing.showroom,
      durationMinutes: timing.movie.duration,
      title: timing.movie.title
    }))

  const requested = movieTimings.map(timing => ({
    date: timing.date,
    time: timing.time,
    showroom: timing.showroom,
    durationMinutes,
    title
  }))

  const conflict = findSchedulingConflict(requested, existing)
  if (conflict) throw new Error(conflict.message)
}

const createMovie = async (req, res) => {
  try {
    await connectDB()

    const { movieTimings = [], ...movieData } = req.body
    if (movieData.description) {
      movieData.description = sanitizeRichText(movieData.description)
    }

    const session = await Movie.startSession()
    session.startTransaction()

    try {
      const movie = new Movie(movieData)
      await movie.save({ session })

      if (movieTimings.length > 0) {
        await assertNoSchedulingConflict(
          movieTimings,
          movie.duration,
          movie.title,
          session
        )

        await MovieTiming.insertMany(
          movieTimings.map(timing => ({
            date: new Date(timing.date),
            time: timing.time,
            showroom: timing.showroom,
            movie: movie._id
          })),
          { session }
        )
      }

      await session.commitTransaction()
      return res.status(200).json({
        message: 'Success! Movie and Timings Created',
        movie
      })
    } catch (error) {
      await session.abortTransaction()
      return res.status(400).json({ message: error.message })
    } finally {
      session.endSession()
    }
  } catch (error) {
    return res.status(500).json({ message: error.message })
  }
}

const updateMovie = async (req, res) => {
  try {
    await connectDB()

    const { movieTimings = [], _id, ...movieData } = req.body
    if (movieData.description) {
      movieData.description = sanitizeRichText(movieData.description)
    }

    const session = await Movie.startSession()
    session.startTransaction()

    try {
      const movie = await Movie.findByIdAndUpdate(_id, movieData, {
        new: true,
        session
      })

      if (!movie) throw new Error('Movie not found')

      if (movieTimings.length > 0) {
        await assertNoSchedulingConflict(
          movieTimings,
          movie.duration,
          movie.title,
          session,
          movie._id
        )
      }

      // Replace this movie's schedule. Timings referenced by an existing booking are kept
      // so that seatbookings.movieTiming never dangles.
      const bookedTimingIds = await SeatBooking.distinct('movieTiming', {
        movie: movie._id
      }).session(session)

      await MovieTiming.deleteMany({
        movie: movie._id,
        _id: { $nin: bookedTimingIds }
      }).session(session)

      if (movieTimings.length > 0) {
        const bookedTimings = await MovieTiming.find({
          _id: { $in: bookedTimingIds }
        })
          .session(session)
          .lean()

        const key = t =>
          `${new Date(t.date).toISOString()}|${t.time}|${String(t.showroom)}`
        const alreadyPersisted = new Set(bookedTimings.map(key))

        const toInsert = movieTimings
          .map(timing => ({
            date: new Date(timing.date),
            time: timing.time,
            showroom: timing.showroom,
            movie: movie._id
          }))
          .filter(t => !alreadyPersisted.has(key(t)))

        if (toInsert.length > 0) {
          await MovieTiming.insertMany(toInsert, { session })
        }
      }

      await session.commitTransaction()
      return res.status(200).json({ message: 'Movie Updated', movie })
    } catch (error) {
      await session.abortTransaction()
      return res.status(400).json({ message: error.message })
    } finally {
      session.endSession()
    }
  } catch (error) {
    return res.status(500).json({ message: error.message })
  }
}

const deleteMovie = async (req, res) => {
  try {
    await connectDB()

    const { movieId } = req.query
    if (!movieId) {
      return res.status(400).json({ message: 'movieId is required' })
    }

    const existingBookings = await SeatBooking.countDocuments({ movie: movieId })
    if (existingBookings > 0) {
      return res.status(409).json({
        message:
          `Cannot delete this movie: ${existingBookings} booking(s) reference it. ` +
          `Cancel those bookings first.`
      })
    }

    const session = await Movie.startSession()
    session.startTransaction()

    try {
      const movie = await Movie.findOneAndDelete({ _id: movieId }).session(
        session
      )

      if (!movie) {
        await session.abortTransaction()
        return res.status(404).json({ message: 'Movie not available' })
      }

      // Cascade: remove dependent records so nothing is left with a dangling reference.
      await MovieTiming.deleteMany({ movie: movieId }).session(session)
      await Review.deleteMany({ movie: movieId }).session(session)

      await session.commitTransaction()
      return res.status(200).json({ message: 'Movie Deleted' })
    } catch (error) {
      await session.abortTransaction()
      return res.status(400).json({ message: error.message })
    } finally {
      session.endSession()
    }
  } catch (error) {
    return res.status(500).json({ message: error.message })
  }
}
