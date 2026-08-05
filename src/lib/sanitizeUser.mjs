/**
 * Strip credential material from a user document.
 *
 * Kept in its own .mjs module so it can be unit tested directly: this function is the last
 * line of defence against the PBKDF2 hash and its salt reaching a browser, via either
 * getServerSideProps page props or the /api/user response that useUser() polls on every
 * page.
 */

export const SENSITIVE_FIELDS = ['hash', 'salt', '__v']

export function sanitizeUser (user) {
  if (!user) return null

  const plain =
    typeof user.toObject === 'function' ? user.toObject() : { ...user }

  for (const field of SENSITIVE_FIELDS) delete plain[field]

  // Round-trip so ObjectId/Date values become serializable for Next.js page props.
  return JSON.parse(JSON.stringify(plain))
}
