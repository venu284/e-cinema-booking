import test from 'node:test'
import assert from 'node:assert/strict'

import { sanitizeUser } from '../src/lib/sanitizeUser.mjs'

/**
 * Regression tests for the credential leak: the raw user document was serialized into
 * getServerSideProps page props and into the /api/user response, embedding the PBKDF2
 * hash and its salt in HTML delivered to every visitor.
 */

const userDoc = () => ({
  _id: '507f1f77bcf86cd799439011',
  firstName: 'Test',
  lastName: 'User',
  email: 'test@example.com',
  hash: 'a3f9c1deadbeefREALPBKDF2HASH',
  salt: 'deadbeefcafe1234',
  category: 'user',
  isVerified: true,
  __v: 0
})

test('sanitizeUser removes hash, salt and __v', () => {
  const result = sanitizeUser(userDoc())

  assert.equal('hash' in result, false)
  assert.equal('salt' in result, false)
  assert.equal('__v' in result, false)
})

test('sanitizeUser preserves the fields the UI needs', () => {
  const result = sanitizeUser(userDoc())

  assert.equal(result.email, 'test@example.com')
  assert.equal(result.firstName, 'Test')
  assert.equal(result.category, 'user')
  assert.equal(result.isVerified, true)
  assert.equal(result._id, '507f1f77bcf86cd799439011')
})

test('sanitizeUser does not mutate the source document', () => {
  const source = userDoc()
  sanitizeUser(source)

  // The caller may still need the hash (e.g. to verify a password) after sanitizing.
  assert.equal(source.hash, 'a3f9c1deadbeefREALPBKDF2HASH')
  assert.equal(source.salt, 'deadbeefcafe1234')
})

test('sanitizeUser handles a Mongoose-style document via toObject()', () => {
  const doc = {
    toObject: () => userDoc()
  }

  const result = sanitizeUser(doc)
  assert.equal('hash' in result, false)
  assert.equal('salt' in result, false)
  assert.equal(result.email, 'test@example.com')
})

test('sanitizeUser returns null for null or undefined', () => {
  assert.equal(sanitizeUser(null), null)
  assert.equal(sanitizeUser(undefined), null)
})

test('sanitizeUser output is JSON-serializable for Next.js page props', () => {
  // getServerSideProps rejects non-serializable values such as ObjectId or Date.
  const result = sanitizeUser({
    ...userDoc(),
    createdAt: new Date('2025-01-01T00:00:00.000Z')
  })

  assert.doesNotThrow(() => JSON.stringify(result))
  assert.equal(typeof result.createdAt, 'string')
})

test('no serialized output of a user document contains credential material', () => {
  // Belt and braces: the failure mode was credential material surviving into a string
  // embedded in HTML, so assert against the serialized form directly.
  const serialized = JSON.stringify(sanitizeUser(userDoc()))

  assert.equal(serialized.includes('REALPBKDF2HASH'), false)
  assert.equal(serialized.includes('deadbeefcafe1234'), false)
})
