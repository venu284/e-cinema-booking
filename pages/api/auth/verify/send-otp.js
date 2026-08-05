import connectDB from '../../../../src/lib/connectDB'
import { withAuth } from '../../../../src/lib/apiAuth'
import { issueOtp, OTP_TTL_SECONDS } from '../../../../src/lib/otp'
import { sendMail, emailLayout, otpBlock } from '../../../../src/lib/mailer'

/**
 * Issue an account-verification code.
 *
 * The target address is taken from the authenticated session, never from the request body,
 * so this endpoint cannot be used to spray codes at arbitrary addresses.
 */
const handler = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST'])
    return res.status(405).json({ success: false, message: 'Method not allowed' })
  }

  try {
    await connectDB()

    const { email, isVerified } = req.user

    if (isVerified) {
      return res
        .status(400)
        .json({ success: false, message: 'Account is already verified' })
    }

    const code = await issueOtp(email)

    await sendMail({
      to: email,
      subject: 'Verify your account - Code Inside',
      html: emailLayout(
        'Account Verification',
        `<p style="color:#555;font-size:16px;line-height:1.6;">
           Thank you for registering. Use the code below to verify your account:
         </p>
         ${otpBlock(code)}
         <p style="color:#555;font-size:16px;line-height:1.6;">
           This code is valid for ${OTP_TTL_SECONDS / 60} minutes and can be used once.
         </p>`
      )
    })

    // Callers branch on `success`; omitting it previously made the UI report a failure
    // even when the code had been sent correctly.
    return res
      .status(200)
      .json({ success: true, message: 'OTP sent to your email' })
  } catch (error) {
    console.error('Error in send-otp:', error.message)
    return res.status(500).json({ success: false, message: 'Server error' })
  }
}

export default withAuth(handler)
