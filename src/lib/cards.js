import crypto from 'crypto'
import { encrypt } from './cryptoUtils'

/**
 * Deterministic fingerprint of a card number, used for duplicate detection.
 *
 * The stored ciphertext cannot serve this purpose: encryption uses a fresh random IV per
 * record, so the same card encrypts differently every time and a unique index over the
 * ciphertext would never collide. An HMAC keyed on a server secret is stable for a given
 * card while remaining useless to anyone without the key.
 */
function fingerprint (digits) {
  const secret = process.env.SALT
  if (!secret) throw new Error('SALT environment variable is not configured')
  return crypto.createHmac('sha256', secret).update(digits).digest('hex')
}

/** A user may save at most this many cards. Previously enforced only in the UI. */
export const MAX_CARDS_PER_USER = 3

/**
 * Shape a card document for a client response.
 *
 * Never returns the decrypted card number and never returns a CVV (which is no longer
 * stored at all). Clients receive only the masked display value plus the billing fields.
 */
export function serializeCard (card) {
  if (!card) return null
  const plain = typeof card.toObject === 'function' ? card.toObject() : { ...card }

  return {
    _id: plain._id,
    user: plain.user,
    lastFour: plain.lastFour,
    maskedNumber: `**** **** **** ${plain.lastFour ?? '____'}`,
    cardType: plain.cardType,
    expiry: plain.expiry,
    street: plain.street,
    city: plain.city,
    state: plain.state,
    zipCode: plain.zipCode
  }
}

const DIGITS_ONLY = /^[0-9]{12,19}$/
const EXPIRY_FORMAT = /^(0[1-9]|1[0-2])\/([0-9]{2})$/

/**
 * Validate and normalize card input.
 * Returns { error } or { value } with the encrypted number and derived lastFour.
 */
export function prepareCardForStorage ({ cardNumber, expiry }) {
  const digits = String(cardNumber ?? '').replace(/[\s-]/g, '')

  if (!DIGITS_ONLY.test(digits)) {
    return { error: 'Card number must be 12 to 19 digits' }
  }

  if (!EXPIRY_FORMAT.test(String(expiry ?? ''))) {
    return { error: 'Expiry must be in MM/YY format' }
  }

  const [month, year] = String(expiry).split('/').map(Number)
  // Compare against the last instant of the expiry month.
  const expiryDate = new Date(2000 + year, month, 0, 23, 59, 59)
  if (expiryDate < new Date()) {
    return { error: 'Card has expired' }
  }

  return {
    value: {
      cardNumber: encrypt(digits),
      fingerprint: fingerprint(digits),
      lastFour: digits.slice(-4)
    }
  }
}
