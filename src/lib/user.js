import User from '../../models/User'
import connectDB from './connectDB'
import {
  createPasswordHash,
  verifyPassword,
  validatePasswordStrength
} from './password'

/**
 * User lookup and creation.
 *
 * Structure originally derived from the Next.js `with-passport` example, whose in-memory
 * user array has been replaced with MongoDB persistence. Password derivation now lives in
 * ./password so the same parameters are shared by signup, login, reset and change.
 */

export async function createUser ({
  username,
  password,
  firstName,
  lastName,
  phone,
  promotions
}) {
  await connectDB()

  const email = String(username ?? '').trim().toLowerCase()
  if (!email) throw new Error('Email is required')

  const strengthError = validatePasswordStrength(password)
  if (strengthError) throw new Error(strengthError)

  const oldEntry = await User.findOne({ email })
  if (oldEntry) {
    throw new Error('User Already Exists, Please Log in.')
  }

  const { salt, hash } = createPasswordHash(password)

  const user = new User({
    email,
    hash,
    salt,
    category: 'user',
    // The schema field is `enabledPromotions`; passing `promotions` meant the marketing
    // opt-in chosen at signup was silently discarded.
    enabledPromotions: Boolean(promotions),
    firstName,
    lastName,
    phone
  })

  await user.save()
  return { username: email, createdAt: Date.now() }
}

/** Look up a user by email. Returns null when absent or on connection failure. */
export async function findUser ({ email }) {
  try {
    await connectDB()
    return await User.findOne({ email: String(email ?? '').trim().toLowerCase() })
  } catch {
    return null
  }
}

/** Compare a candidate password against an already-fetched user document. */
export function validatePassword (user, inputPassword) {
  if (!user) return false
  return verifyPassword(inputPassword, user.salt, user.hash)
}
