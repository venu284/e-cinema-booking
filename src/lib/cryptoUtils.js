import crypto from 'crypto'

/**
 * Symmetric field encryption for data at rest.
 *
 * A fresh random IV is generated per encryption and stored alongside the ciphertext as
 * "<iv>:<ciphertext>". Previously a single IV was read from the environment and reused for
 * every value, which made AES-CBC deterministic: identical card numbers produced identical
 * ciphertext, so equality — and therefore duplicates — leaked without the key.
 *
 * An authentication tag is included via GCM so tampering with stored ciphertext is
 * detected rather than silently decrypting to garbage.
 */

const ALGORITHM = 'aes-256-gcm'
const IV_LENGTH = 12 // 96-bit nonce, the recommended size for GCM

function getKey () {
  const raw = process.env.ENCRYPTION_KEY
  if (!raw) {
    throw new Error('ENCRYPTION_KEY environment variable is not configured')
  }

  const key = Buffer.from(raw, 'utf8')
  if (key.length !== 32) {
    throw new Error(
      `ENCRYPTION_KEY must be exactly 32 bytes (got ${key.length})`
    )
  }
  return key
}

export const encrypt = text => {
  const iv = crypto.randomBytes(IV_LENGTH)
  const cipher = crypto.createCipheriv(ALGORITHM, getKey(), iv)

  const ciphertext = Buffer.concat([
    cipher.update(String(text), 'utf8'),
    cipher.final()
  ])
  const tag = cipher.getAuthTag()

  return `${iv.toString('hex')}:${tag.toString('hex')}:${ciphertext.toString('hex')}`
}

export const decrypt = payload => {
  if (typeof payload !== 'string') {
    throw new Error('Cannot decrypt a non-string value')
  }

  const parts = payload.split(':')
  if (parts.length !== 3) {
    throw new Error('Malformed ciphertext')
  }

  const [ivHex, tagHex, dataHex] = parts
  const decipher = crypto.createDecipheriv(
    ALGORITHM,
    getKey(),
    Buffer.from(ivHex, 'hex')
  )
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'))

  return Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final()
  ]).toString('utf8')
}
