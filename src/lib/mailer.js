import { createTransport } from 'nodemailer'

/**
 * Shared transactional-mail transport.
 *
 * The sender address was previously hardcoded to a personal Gmail account in seven
 * separate files; it is now configuration.
 */
const FROM_ADDRESS =
  process.env.MAIL_FROM || 'no-reply@ecinema.example.com'

let cachedTransport = null

function getTransport () {
  if (cachedTransport) return cachedTransport

  cachedTransport = createTransport({
    host: process.env.SMTP_HOST || 'smtp-relay.brevo.com',
    port: Number(process.env.SMTP_PORT || 587),
    auth: {
      user: process.env.BREVO_USER,
      pass: process.env.BREVO_PASSWORD
    }
  })

  return cachedTransport
}

/**
 * Send a transactional email.
 *
 * Delivery failure never propagates: an SMTP outage must not roll back a completed booking
 * or leave a verified account un-verified. Failures are logged and swallowed.
 */
export async function sendMail ({ to, subject, html }) {
  try {
    await getTransport().sendMail({ from: FROM_ADDRESS, to, subject, html })
    return true
  } catch (error) {
    console.error(`Failed to send "${subject}" to ${to}:`, error.message)
    return false
  }
}

/** Shared wrapper so every email renders consistently. */
export function emailLayout (title, bodyHtml) {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; background-color: #f4f4f4; border-radius: 10px;">
      <div style="text-align: center; padding-bottom: 20px;">
        <h2 style="color: #333;">${title}</h2>
      </div>
      ${bodyHtml}
      <hr style="border: none; border-top: 1px solid #ddd; margin: 20px 0;" />
      <p style="color: #999; font-size: 12px; text-align: center;">
        This is an automated message from E-Cinema Booking.
      </p>
    </div>
  `
}

/** Markup for a prominent one-time code. */
export function otpBlock (code) {
  return `
    <div style="text-align: center; margin: 20px 0;">
      <span style="display: inline-block; padding: 15px 30px; font-size: 24px; font-weight: bold; letter-spacing: 5px; color: #FF6F61; background-color: #ffe6e1; border-radius: 5px;">
        ${code}
      </span>
    </div>
  `
}
