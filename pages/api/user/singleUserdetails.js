import User from '../../../models/User.js'
import connectDB from '../../../src/lib/connectDB.js'
import { withAuth, canActOnUser } from '../../../src/lib/apiAuth'

/**
 * Fetch one user profile.
 *
 * Readable only by that user or an administrator, and never including credential material.
 * The previous implementation was unauthenticated and returned the full document, hash and
 * salt included.
 */
const handler = async (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET'])
    return res.status(405).json({ message: 'Method not allowed' })
  }

  try {
    await connectDB()

    const { userId } = req.query
    if (!userId) {
      return res.status(400).json({ message: 'userId is required' })
    }

    if (!canActOnUser(req.user, userId)) {
      return res.status(403).json({ message: 'Not permitted' })
    }

    const userdetails = await User.findById(userId).select('-hash -salt').lean()
    if (!userdetails) {
      return res.status(404).json({ message: 'User not found' })
    }

    return res.status(200).json({ message: 'User details found', userdetails })
  } catch (error) {
    console.error('Error fetching user:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}

export default withAuth(handler)
