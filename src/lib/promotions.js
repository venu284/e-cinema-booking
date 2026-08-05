import Promotion from '../../models/Promotion'

/**
 * Promotion validation.
 *
 * Shared between /api/promotions/apply (which previews a discount) and the booking write
 * path (which must re-validate). Validating in only one place would let a client apply a
 * code, wait for it to expire or be unpublished, and still book at the discounted rate.
 */

/**
 * Resolve a promotion code to a usable discount for a given movie.
 * Returns `{ discountRate: 0, appliedCode: null }` when the code is absent or invalid.
 */
export async function resolveDiscountRate (code, movieId) {
  const result = await validatePromotion(code, movieId)
  if (!result.valid) return { discountRate: 0, appliedCode: null }

  return {
    discountRate: result.promotion.discountRate ?? 0,
    appliedCode: result.promotion.code
  }
}

/**
 * Full validation with a reason, for endpoints that report why a code was rejected.
 * Returns `{ valid: true, promotion }` or `{ valid: false, reason }`.
 */
export async function validatePromotion (code, movieId) {
  if (!code || !movieId) {
    return { valid: false, reason: 'Promotion code and movie ID are required.' }
  }

  const promotion = await Promotion.findOne({
    code: String(code).trim().toUpperCase()
  })

  if (!promotion) {
    return { valid: false, reason: 'Invalid promotion code.' }
  }

  const now = new Date()
  if (now < promotion.promotionStartDate || now > promotion.promotionEndDate) {
    return { valid: false, reason: 'This promotion is not currently active.' }
  }

  if (promotion.status !== 'Public') {
    return { valid: false, reason: 'This promotion is not active.' }
  }

  const scoped = promotion.selectedMovies ?? []
  if (scoped.length > 0) {
    const applies = scoped.some(id => String(id) === String(movieId))
    if (!applies) {
      return {
        valid: false,
        reason: 'This promotion is not valid for the selected movie.'
      }
    }
  }

  const rate = Number(promotion.discountRate)
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
    return { valid: false, reason: 'This promotion is misconfigured.' }
  }

  return { valid: true, promotion }
}
