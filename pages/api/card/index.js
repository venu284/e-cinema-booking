import Card from '../../../models/PaymentCard.js'
import connectDB from '../../../src/lib/connectDB.js'
import { withAdmin } from '../../../src/lib/apiAuth'
import { serializeCard } from '../../../src/lib/cards'

/**
 * Administrative listing of saved cards.
 *
 * SECURITY: this endpoint previously required no authentication and returned every card in
 * the database with the number and CVV decrypted. It is now administrator-only and returns
 * masked values only — the plaintext card number never leaves the server.
 */
const searchAllCardDetails = async (req, res) => {
  try {
    await connectDB()

    const cards = await Card.find({}).sort({ createdAt: -1 })

    if (cards.length === 0) {
      return res.status(404).json({ message: 'Card Details not found', details: [] })
    }

    return res.status(200).json({
      message: 'Card Details Found',
      details: cards.map(serializeCard)
    })
  } catch (error) {
    console.error('Error fetching card details:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}

const handler = async (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET'])
    return res.status(405).json({ message: 'Method not allowed' })
  }
  return searchAllCardDetails(req, res)
}

export default withAdmin(handler)
