import User from '../../../../models/User'
import connectDB from '../../../../src/lib/connectDB'
import { withAuth } from '../../../../src/lib/apiAuth'
import { verifyAndConsumeOtp } from '../../../../src/lib/otp'

/**
 * Verify the account belonging to the authenticated session.
 *
 * The email is read from the session rather than the body, so a caller cannot verify
 * somebody else's account by submitting their address.
 */
const handler = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST'])
    return res.status(405).json({ success: false, message: 'Method not allowed' })
  }

  try {
    await connectDB()

    const { email } = req.user
    const { otp } = req.body ?? {}

    if (!otp) {
      return res.status(400).json({ success: false, message: 'OTP is required' })
    }

    const consumed = await verifyAndConsumeOtp(email, otp)
    if (!consumed) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid or expired OTP' })
    }

    await User.updateOne({ email }, { isVerified: true })

    return res
      .status(200)
      .json({ success: true, message: 'Account verified successfully' })
  } catch (error) {
    console.error('Error in verify-otp:', error.message)
    return res.status(500).json({ success: false, message: 'Server error' })
  }
}

export default withAuth(handler)
