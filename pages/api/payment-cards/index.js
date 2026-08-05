import Card from '../../../models/PaymentCard'
import connectDB from '../../../src/lib/connectDB'
import { withAuth } from '../../../src/lib/apiAuth'
import { serializeCard } from '../../../src/lib/cards'

/**
 * List the authenticated user's saved cards, masked.
 *
 * The owner is taken from the session; the previous implementation read `userId` from the
 * query string, so any caller could list any user's cards.
 */
const handler = async (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET'])
    return res.status(405).json({ message: 'Method not allowed' })
  }

  try {
    await connectDB()

    const paymentCards = await Card.find({ user: req.user._id }).sort({
      createdAt: -1
    })

    return res
      .status(200)
      .json({ paymentCards: paymentCards.map(serializeCard) })
  } catch (error) {
    console.error('Error fetching payment cards:', error.message)
    return res.status(500).json({ message: 'Internal server error.' })
  }
}

export default withAuth(handler)
