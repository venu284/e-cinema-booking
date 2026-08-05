import connectDB from '../../../src/lib/connectDB'
import { withAuth } from '../../../src/lib/apiAuth'
import { validatePromotion } from '../../../src/lib/promotions'

/**
 * Preview the discount a promotion code would grant for a movie.
 *
 * The rate returned here is advisory only — the booking endpoint re-validates the code and
 * recomputes the price, so a stale or tampered preview cannot affect what is charged.
 */
const handler = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST'])
    return res.status(405).json({ message: 'Method not allowed' })
  }

  try {
    await connectDB()

    const { code, movieId } = req.body ?? {}
    const result = await validatePromotion(code, movieId)

    if (!result.valid) {
      return res.status(400).json({ message: result.reason })
    }

    return res.status(200).json({
      message: 'Promotion applied successfully.',
      discountRate: result.promotion.discountRate,
      promotionName: result.promotion.name
    })
  } catch (error) {
    console.error('Error applying promotion:', error.message)
    return res.status(500).json({ message: 'Internal server error.' })
  }
}

export default withAuth(handler)
