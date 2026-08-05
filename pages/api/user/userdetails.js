import User from '../../../models/User.js'
import SeatBooking from '../../../models/SeatBooking.js'
import Card from '../../../models/PaymentCard.js'
import Review from '../../../models/Review.js'
import connectDB from '../../../src/lib/connectDB.js'
import { withAuth, withAdmin, canActOnUser, sanitizeUser } from '../../../src/lib/apiAuth'
import { stripHtml } from '../../../src/lib/sanitize'
import { sendMail, emailLayout } from '../../../src/lib/mailer'

export default async function handler (req, res) {
  switch (req.method) {
    case 'GET':
      return withAdmin(searchUsers)(req, res)
    case 'PUT':
      return withAuth(updateUserDetails)(req, res)
    case 'DELETE':
      return withAdmin(deleteUserDetails)(req, res)
    default:
      res.setHeader('Allow', ['GET', 'PUT', 'DELETE'])
      return res.status(405).json({ message: 'Method not allowed' })
  }
}

const searchUsers = async (req, res) => {
  try {
    await connectDB()

    // Projection strips hash/salt at the query level so credential material never even
    // enters application memory. This listing previously returned both for every user.
    const details = await User.find({})
      .select('-hash -salt')
      .sort({ createdAt: -1 })
      .lean()

    if (details.length === 0) {
      return res.status(404).json({ message: 'No Users found', details: [] })
    }

    return res.status(200).json({ message: 'Users Found', details })
  } catch (error) {
    console.error('Error listing users:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}

/**
 * Update a profile.
 *
 * SECURITY: `category` and `status` are privilege fields. The previous implementation
 * copied them straight from the request body with no authentication, so any caller could
 * promote themselves to administrator. They are now applied only for an administrator
 * acting on someone else, and every other field goes through an explicit allow-list.
 */
const updateUserDetails = async (req, res) => {
  try {
    await connectDB()

    const targetUserId = req.query.userId || String(req.user._id)

    if (!canActOnUser(req.user, targetUserId)) {
      return res
        .status(403)
        .json({ message: 'You may only update your own profile' })
    }

    const { profile = {}, address = {} } = req.body ?? {}

    const update = {}

    // --- fields any user may change about themselves ---
    if (profile.firstName !== undefined) update.firstName = stripHtml(profile.firstName)
    if (profile.lastName !== undefined) update.lastName = stripHtml(profile.lastName)
    if (profile.phone !== undefined) update.phone = stripHtml(profile.phone)
    if (profile.image !== undefined) update.image = stripHtml(profile.image)
    if (profile.enabledPromotions !== undefined) {
      update.enabledPromotions = Boolean(profile.enabledPromotions)
    }

    if (address.street !== undefined) update['address.street'] = stripHtml(address.street)
    if (address.city !== undefined) update['address.city'] = stripHtml(address.city)
    if (address.state !== undefined) update['address.state'] = stripHtml(address.state)
    if (address.zipcode !== undefined) update['address.zipCode'] = Number(address.zipcode)
    if (address.zipCode !== undefined) update['address.zipCode'] = Number(address.zipCode)

    // --- privilege fields: administrators only ---
    const isAdmin = req.user.category === 'admin'
    if (isAdmin) {
      if (profile.category !== undefined) {
        if (!['user', 'admin'].includes(profile.category)) {
          return res.status(400).json({ message: 'Invalid role' })
        }
        // Refuse self-demotion, which can strip the last administrator.
        if (String(req.user._id) === String(targetUserId) && profile.category !== 'admin') {
          return res
            .status(400)
            .json({ message: 'You cannot change your own role' })
        }
        update.category = profile.category
      }
      if (profile.status !== undefined) update.status = Boolean(profile.status)
    } else if (profile.category !== undefined || profile.status !== undefined) {
      return res
        .status(403)
        .json({ message: 'Only an administrator may change role or account status' })
    }

    const updatedUser = await User.findOneAndUpdate(
      { _id: targetUserId },
      { $set: update },
      { new: true, runValidators: true }
    ).select('-hash -salt')

    if (!updatedUser) {
      return res.status(404).json({ message: 'User not found' })
    }

    await sendMail({
      to: updatedUser.email,
      subject: 'Your Profile Has Been Updated',
      html: emailLayout(
        'Profile Updated Successfully',
        `<p style="color:#555;font-size:16px;line-height:1.6;">
           Your profile information was updated. If this was not you, contact support immediately.
         </p>`
      )
    })

    return res
      .status(200)
      .json({ message: 'Details Updated', user: sanitizeUser(updatedUser) })
  } catch (error) {
    console.error('Error updating user:', error.message)
    return res.status(500).json({ message: 'Internal Server Error' })
  }
}

const deleteUserDetails = async (req, res) => {
  try {
    await connectDB()

    const { userId } = req.query
    if (!userId) {
      return res.status(400).json({ message: 'userId is required' })
    }

    if (String(req.user._id) === String(userId)) {
      return res
        .status(400)
        .json({ message: 'You cannot delete your own account' })
    }

    const user = await User.findOneAndDelete({ _id: userId })
    if (!user) {
      return res.status(404).json({ message: 'User not available' })
    }

    // Cascade so no orphaned records reference a deleted user.
    await Promise.all([
      Card.deleteMany({ user: userId }),
      Review.deleteMany({ user: userId }),
      SeatBooking.deleteMany({ user: userId })
    ])

    return res.status(200).json({ message: 'User Deleted' })
  } catch (error) {
    console.error('Error deleting user:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}
