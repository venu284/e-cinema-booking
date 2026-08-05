import Showroom from '../../../models/Showroom.js'
import MovieTiming from '../../../models/MovieTiming.js'
import connectDB from '../../../src/lib/connectDB.js'
import { withAuth, withAdmin } from '../../../src/lib/apiAuth'
import { stripHtml } from '../../../src/lib/sanitize'

export default async function handler (req, res) {
  switch (req.method) {
    case 'GET':
      return withAuth(searchAllShowrooms)(req, res)
    case 'POST':
      return withAdmin(createShowroom)(req, res)
    case 'PUT':
      return withAdmin(editShowroom)(req, res)
    case 'DELETE':
      return withAdmin(deleteShowroom)(req, res)
    default:
      res.setHeader('Allow', ['GET', 'POST', 'PUT', 'DELETE'])
      return res.status(405).json({ message: 'Method not allowed' })
  }
}

const searchAllShowrooms = async (req, res) => {
  try {
    await connectDB()
    const details = await Showroom.find({}).sort({ createdAt: -1 }).lean()

    if (details.length === 0) {
      return res.status(404).json({ message: 'Showrooms not found', details: [] })
    }
    return res.status(200).json({ message: 'Showrooms Found', details })
  } catch (error) {
    console.error('Error listing showrooms:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}

const createShowroom = async (req, res) => {
  try {
    await connectDB()

    const name = stripHtml(req.body?.name)
    if (!name) {
      return res.status(400).json({ message: 'Showroom name is required' })
    }

    const showroom = await new Showroom({ name, user: req.user._id }).save()
    return res
      .status(200)
      .json({ message: 'Success! Showroom Created', showroom })
  } catch (error) {
    console.error('Error creating showroom:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}

const editShowroom = async (req, res) => {
  try {
    await connectDB()

    const { _id, name } = req.body ?? {}
    if (!_id) {
      return res.status(400).json({ message: 'Showroom id is required' })
    }

    const showroom = await Showroom.findByIdAndUpdate(
      _id,
      { name: stripHtml(name) },
      { new: true, runValidators: true }
    )

    if (!showroom) {
      return res.status(404).json({ message: 'Showroom not found' })
    }
    return res.status(200).json({ message: 'Showroom Updated', showroom })
  } catch (error) {
    console.error('Error updating showroom:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}

const deleteShowroom = async (req, res) => {
  try {
    await connectDB()

    const { showroomId } = req.query
    if (!showroomId) {
      return res.status(400).json({ message: 'showroomId is required' })
    }

    // A showroom with scheduled showings cannot be removed: doing so would orphan those
    // timings and silently break every booking that references them.
    const scheduled = await MovieTiming.countDocuments({ showroom: showroomId })
    if (scheduled > 0) {
      return res.status(409).json({
        message: `Cannot delete this showroom: ${scheduled} showtime(s) are scheduled in it.`
      })
    }

    const showroom = await Showroom.findOneAndDelete({ _id: showroomId })
    if (!showroom) {
      return res.status(404).json({ message: 'Showroom not available' })
    }

    return res.status(200).json({ message: 'Showroom Deleted' })
  } catch (error) {
    console.error('Error deleting showroom:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}
