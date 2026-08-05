import crypto from 'crypto'

/**
 * Password hashing primitives.
 *
 * Derived from the Next.js `with-passport` example's parameters (PBKDF2-SHA512, 1000
 * iterations, 64-byte key, 16-byte random salt) and kept identical so existing stored
 * credentials remain verifiable. Centralized here because the same derivation was
 * previously copy-pasted into three route files.
 */

const ITERATIONS = 1000
const KEY_LENGTH = 64
const DIGEST = 'sha512'

export const MIN_PASSWORD_LENGTH = 8

export function hashPassword (password, salt) {
  return crypto
    .pbkdf2Sync(password, salt, ITERATIONS, KEY_LENGTH, DIGEST)
    .toString('hex')
}

/** Produce a fresh salt+hash pair for a new or rotated password. */
export function createPasswordHash (password) {
  const salt = crypto.randomBytes(16).toString('hex')
  return { salt, hash: hashPassword(password, salt) }
}

/** Compare a candidate password against a stored salt+hash, in constant time. */
export function verifyPassword (password, salt, expectedHash) {
  if (!password || !salt || !expectedHash) return false

  const actual = Buffer.from(hashPassword(password, salt), 'utf8')
  const expected = Buffer.from(expectedHash, 'utf8')
  if (actual.length !== expected.length) return false

  return crypto.timingSafeEqual(actual, expected)
}

/** Reject passwords that are trivially weak. Returns an error string, or null if valid. */
export function validatePasswordStrength (password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters long`
  }
  return null
}
