import connectDB from '../../../src/lib/connectDB.js'
import Movie from '../../../models/Movie.js'
import { sanitizeRichText } from '../../../src/lib/sanitize'

/** Public movie catalogue. Intentionally unauthenticated. */
export default async function handler (req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET'])
    return res.status(405).json({ message: 'Method not allowed' })
  }
  return searchAllMovies(req, res)
}

const searchAllMovies = async (req, res) => {
  try {
    await connectDB()

    const details = await Movie.find({}).sort({ createdAt: -1 }).lean()

    if (details.length === 0) {
      return res.status(404).json({ message: 'Movies not found', details: [] })
    }

    // Descriptions are sanitized on write; re-sanitizing on read covers records created
    // before that was enforced, since clients render this HTML directly.
    return res.status(200).json({
      message: 'Movies Found',
      details: details.map(movie => ({
        ...movie,
        description: sanitizeRichText(movie.description)
      }))
    })
  } catch (error) {
    console.error('Error listing movies:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}
