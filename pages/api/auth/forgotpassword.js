import connectDB from '../../../src/lib/connectDB'
import User from '../../../models/User'
import { issueOtp, verifyOtp, verifyAndConsumeOtp, OTP_TTL_SECONDS } from '../../../src/lib/otp'
import { createPasswordHash, validatePasswordStrength } from '../../../src/lib/password'
import { sendMail, emailLayout, otpBlock } from '../../../src/lib/mailer'

export default async function handler (req, res) {
  switch (req.method) {
    case 'GET':
      return requestResetCode(req, res)
    case 'POST':
      return checkResetCode(req, res)
    case 'PUT':
      return resetPassword(req, res)
    default:
      res.setHeader('Allow', ['GET', 'POST', 'PUT'])
      return res.status(405).json({ message: 'Method not allowed' })
  }
}

/**
 * Always responds with the same message whether or not the address is registered, so this
 * endpoint cannot be used to enumerate which emails have accounts.
 */
const GENERIC_RESPONSE = {
  message: 'If that email is registered, a reset code has been sent to it.'
}

const requestResetCode = async (req, res) => {
  try {
    await connectDB()

    const email = String(req.query.email || '').trim().toLowerCase()
    if (!email) {
      return res.status(400).json({ message: 'Email is required' })
    }

    const user = await User.findOne({ email })
    if (!user) {
      return res.status(200).json(GENERIC_RESPONSE)
    }

    const code = await issueOtp(email)

    await sendMail({
      to: email,
      subject: 'Reset Your Password - Code Inside',
      html: emailLayout(
        'Password Reset Request',
        `<p style="color:#555;font-size:16px;line-height:1.6;">
           We received a request to reset your account password. Use the code below to continue:
         </p>
         ${otpBlock(code)}
         <p style="color:#555;font-size:16px;line-height:1.6;">
           This code is valid for ${OTP_TTL_SECONDS / 60} minutes and can be used once.
           If you did not request a reset, you can safely ignore this email.
         </p>`
      )
    })

    return res.status(200).json(GENERIC_RESPONSE)
  } catch (error) {
    console.error('Error issuing reset code:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}

/**
 * Checks a code without consuming it, so the UI can advance to the "choose a new password"
 * step. The code is only consumed by the PUT that actually changes the password.
 */
const checkResetCode = async (req, res) => {
  try {
    await connectDB()

    const email = String(req.body?.email || req.query.email || '').trim().toLowerCase()
    const otp = req.body?.otp ?? req.query.otp

    if (!email || !otp) {
      return res.status(400).json({ success: false, message: 'Email and code are required' })
    }

    const valid = await verifyOtp(email, otp)
    if (!valid) {
      return res.status(400).json({ success: false, message: 'Invalid or expired code' })
    }

    return res.status(200).json({ success: true, message: 'Code verified' })
  } catch (error) {
    console.error('Error verifying reset code:', error.message)
    return res.status(500).json({ success: false, message: 'Internal server error' })
  }
}

/**
 * Reset the password.
 *
 * SECURITY: this previously accepted `email` and `password` as query parameters and reset
 * the account with no proof of ownership whatsoever — knowing an email address was enough
 * to take over any account, including an administrator's. The reset is now bound to
 * possession of a valid one-time code, which is consumed atomically with the change, and
 * credentials are read from the request body rather than the URL so they do not leak into
 * server logs or browser history.
 */
const resetPassword = async (req, res) => {
  try {
    await connectDB()

    const email = String(req.body?.email || '').trim().toLowerCase()
    const { otp, password } = req.body ?? {}

    if (!email || !otp || !password) {
      return res
        .status(400)
        .json({ success: false, message: 'Email, code and new password are required' })
    }

    const strengthError = validatePasswordStrength(password)
    if (strengthError) {
      return res.status(400).json({ success: false, message: strengthError })
    }

    const consumed = await verifyAndConsumeOtp(email, otp)
    if (!consumed) {
      return res.status(400).json({ success: false, message: 'Invalid or expired code' })
    }

    const { salt, hash } = createPasswordHash(password)
    const updated = await User.findOneAndUpdate(
      { email },
      { salt, hash },
      { new: true }
    )

    if (!updated) {
      return res.status(400).json({ success: false, message: 'Unable to reset password' })
    }

    await sendMail({
      to: email,
      subject: 'Your password was changed',
      html: emailLayout(
        'Password Changed',
        `<p style="color:#555;font-size:16px;line-height:1.6;">
           Your account password was just changed. If this was not you, contact support immediately.
         </p>`
      )
    })

    return res.status(200).json({ success: true, message: 'Password updated' })
  } catch (error) {
    console.error('Error resetting password:', error.message)
    return res.status(500).json({ success: false, message: 'Internal server error' })
  }
}
