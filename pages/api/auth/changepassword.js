import connectDB from '../../../src/lib/connectDB'
import User from '../../../models/User'
import { withAuth } from '../../../src/lib/apiAuth'
import {
  createPasswordHash,
  verifyPassword,
  validatePasswordStrength
} from '../../../src/lib/password'
import { sendMail, emailLayout } from '../../../src/lib/mailer'

/**
 * Change the authenticated user's password.
 *
 * The account is identified by the session, not by an email in the request body — the
 * previous implementation would change any account whose address the caller supplied.
 */
const changePassword = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST'])
    return res.status(405).json({ message: 'Method not allowed' })
  }

  try {
    await connectDB()

    const { currentPassword, newPassword } = req.body ?? {}

    if (!currentPassword || !newPassword) {
      return res
        .status(400)
        .json({ message: 'Current and new password are required' })
    }

    const strengthError = validatePasswordStrength(newPassword)
    if (strengthError) {
      return res.status(400).json({ message: strengthError })
    }

    const user = await User.findById(req.user._id)
    if (!user) {
      return res.status(404).json({ message: 'User not found' })
    }

    if (!verifyPassword(currentPassword, user.salt, user.hash)) {
      return res.status(400).json({ message: 'Current password is incorrect' })
    }

    const { salt, hash } = createPasswordHash(newPassword)
    user.salt = salt
    user.hash = hash
    await user.save()

    await sendMail({
      to: user.email,
      subject: 'Your password was changed',
      html: emailLayout(
        'Password Changed',
        `<p style="color:#555;font-size:16px;line-height:1.6;">
           Your account password was just changed. If this was not you, contact support immediately.
         </p>`
      )
    })

    return res.status(200).json({ message: 'Password changed successfully' })
  } catch (error) {
    console.error('Error changing password:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}

export default withAuth(changePassword)
