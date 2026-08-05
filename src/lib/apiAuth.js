import { getLoginSession } from './auth'
import User from '../../models/User'
import connectDB from './connectDB'

/**
 * Server-side authorization helpers for API routes.
 *
 * Before this module existed, only /api/user resolved a session; every other route was
 * callable anonymously. These wrappers make the session the single source of truth for
 * identity — route handlers must never trust a user id supplied in the query string or body.
 */

/** Fields that must never leave the server. */
const SENSITIVE_FIELDS = ['hash', 'salt', '__v']

/**
 * Strip credential material from a user document before it is sent to a client or
 * embedded in page props by getServerSideProps.
 */
export function sanitizeUser (user) {
  if (!user) return null
  const plain = typeof user.toObject === 'function' ? user.toObject() : { ...user }
  for (const field of SENSITIVE_FIELDS) delete plain[field]
  return JSON.parse(JSON.stringify(plain))
}

/**
 * Resolve the authenticated user from the sealed session cookie.
 * Returns null when there is no valid session or the account has been deactivated.
 */
export async function getSessionUser (req) {
  try {
    const session = await getLoginSession(req)
    const email = session?._doc?.email ?? session?.email
    if (!email) return null

    await connectDB()
    const user = await User.findOne({ email })
    if (!user) return null
    if (user.status === false) return null

    return user
  } catch {
    return null
  }
}

/**
 * Wrap an API route handler so it runs only for an authenticated caller.
 *
 * @param handler        the route handler; receives `req.user`
 * @param options.role   'admin' to additionally require an administrator
 * @param options.verified  true to additionally require a verified account
 */
export function withAuth (handler, { role, verified } = {}) {
  return async function guardedHandler (req, res) {
    const user = await getSessionUser(req)

    if (!user) {
      return res.status(401).json({ message: 'Authentication required' })
    }

    if (role === 'admin' && user.category !== 'admin') {
      return res.status(403).json({ message: 'Administrator access required' })
    }

    if (verified && !user.isVerified) {
      return res.status(403).json({ message: 'Account verification required' })
    }

    req.user = user
    return handler(req, res)
  }
}

/** Convenience wrapper for administrator-only routes. */
export function withAdmin (handler) {
  return withAuth(handler, { role: 'admin' })
}

/**
 * True when the caller may act on behalf of `targetUserId`.
 * Administrators may act on anyone; everyone else only on themselves.
 */
export function canActOnUser (requestUser, targetUserId) {
  if (!requestUser || !targetUserId) return false
  if (requestUser.category === 'admin') return true
  return String(requestUser._id) === String(targetUserId)
}
