import crypto from 'crypto'
import otpGenerator from 'otp-generator'
import Otp from '../../models/Otp'

/**
 * One-time password lifecycle.
 *
 * Centralized because the generate/hash/verify logic was previously duplicated across
 * three route files with subtly different behavior. Codes are stored only as HMAC digests
 * and are consumed (deleted) on successful verification, so a code cannot be replayed.
 * The Otp model carries a TTL index, so unused codes self-expire after OTP_TTL_SECONDS.
 */

export const OTP_TTL_SECONDS = 300

function hashOtp (code) {
  const secret = process.env.SALT
  if (!secret) throw new Error('SALT environment variable is not configured')
  return crypto.createHmac('sha256', secret).update(String(code)).digest('hex')
}

/** Generate, persist (hashed), and return a fresh code for `email`. */
export async function issueOtp (email) {
  const code = otpGenerator.generate(8, {
    digits: true,
    lowerCaseAlphabets: false,
    upperCaseAlphabets: true,
    specialChars: false
  })

  // Invalidate any outstanding codes so only the newest one is usable.
  await Otp.deleteMany({ email })
  await new Otp({ email, otp: hashOtp(code) }).save()

  return code
}

/**
 * Verify a submitted code without consuming it.
 * Used where the caller needs to check validity before performing a further step.
 */
export async function verifyOtp (email, code) {
  if (!email || !code) return false

  const record = await Otp.findOne({ email }).sort({ _id: -1 })
  if (!record) return false

  const submitted = hashOtp(code)
  // Constant-time comparison: both operands are fixed-length hex digests.
  const expected = Buffer.from(record.otp, 'utf8')
  const actual = Buffer.from(submitted, 'utf8')
  if (expected.length !== actual.length) return false

  return crypto.timingSafeEqual(expected, actual)
}

/**
 * Verify a submitted code and delete it on success, so it cannot be reused.
 * This is the function any state-changing flow must call.
 */
export async function verifyAndConsumeOtp (email, code) {
  const valid = await verifyOtp(email, code)
  if (!valid) return false

  await Otp.deleteMany({ email })
  return true
}
