import { createUser } from '../../../src/lib/user'
import { sendMail, emailLayout } from '../../../src/lib/mailer'

export default async function signup (req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST'])
    return res.status(405).json({ message: 'Method not allowed' })
  }

  try {
    const { username, password, firstName, lastName, phone, promotions } =
      req.body ?? {}

    if (!username || !password || !firstName || !lastName || !phone) {
      return res.status(400).json({ message: 'All fields are required' })
    }

    await createUser({ username, password, firstName, lastName, phone, promotions })

    await sendMail({
      to: username,
      subject: 'Welcome to E-Cinema Booking',
      html: emailLayout(
        'Welcome to Our Community!',
        `<p style="color:#555;font-size:16px;line-height:1.6;">
           Hi <strong>${firstName}</strong>,
         </p>
         <p style="color:#555;font-size:16px;line-height:1.6;">
           Your account has been created. Verify your email to start booking tickets.
         </p>`
      )
    })

    return res.status(200).json({ done: true })
  } catch (error) {
    // Validation and duplicate-account errors are the caller's fault, not a server fault.
    console.error('Signup failed:', error.message)
    return res.status(400).json({ message: error.message })
  }
}
