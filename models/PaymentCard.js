import mongoose from 'mongoose'

/**
 * A customer's saved payment card.
 *
 * SECURITY: the CVV is deliberately NOT stored. Retaining the card verification value
 * after authorization is prohibited by PCI-DSS regardless of whether it is encrypted, so
 * the field was removed rather than protected. The card number is stored encrypted
 * (AES-256-CBC) and only ever returned to clients in masked form.
 *
 * `lastFour` is kept in plaintext so the UI can label a saved card without the server
 * having to decrypt every record on read.
 */
const paymentCardSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'users',
      required: true,
      index: true
    },
    cardNumber: {
      type: String,
      required: true
    },
    lastFour: {
      type: String,
      required: true,
      match: [/^[0-9]{4}$/, 'lastFour must be exactly 4 digits']
    },
    // Deterministic HMAC of the card digits. Encryption uses a random IV per record, so
    // the ciphertext differs every time and cannot be used to detect duplicates.
    fingerprint: {
      type: String,
      required: true
    },
    expiry: {
      type: String,
      required: true
    },
    cardType: {
      type: String,
      required: true
    },
    street: {
      type: String,
      required: true
    },
    city: {
      type: String,
      required: true
    },
    state: {
      type: String,
      required: true
    },
    zipCode: {
      type: Number,
      required: true
    }
  },
  { timestamps: true }
)

// One saved record per user per physical card, keyed on the deterministic fingerprint.
// The previous global unique index on cardNumber meant a card could never be saved by two
// different people; indexing the ciphertext instead would never collide at all.
paymentCardSchema.index({ user: 1, fingerprint: 1 }, { unique: true })

const Card = mongoose.models.cards || mongoose.model('cards', paymentCardSchema)

export default Card
