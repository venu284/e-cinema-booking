import Card from '../../../models/PaymentCard'
import connectDB from '../../../src/lib/connectDB'
import { withAuth, canActOnUser } from '../../../src/lib/apiAuth'
import {
  serializeCard,
  prepareCardForStorage,
  MAX_CARDS_PER_USER
} from '../../../src/lib/cards'

/**
 * Saved-card CRUD, scoped to the authenticated owner.
 *
 * Every handler resolves ownership from the session. The previous implementation accepted
 * a card id or user id from the request and performed no ownership check, so any caller
 * could read, modify or delete anyone's card — and responses included the decrypted
 * number and CVV.
 */
const handler = async (req, res) => {
  switch (req.method) {
    case 'GET':
      return searchCardDetail(req, res)
    case 'POST':
      return createCardDetails(req, res)
    case 'PUT':
      return updateCardDetail(req, res)
    case 'DELETE':
      return deleteCardDetails(req, res)
    default:
      res.setHeader('Allow', ['GET', 'POST', 'PUT', 'DELETE'])
      return res.status(405).json({ message: 'Method not allowed' })
  }
}

/** Load a card only if the caller owns it (or is an administrator). */
const findOwnedCard = async (req, cardId) => {
  if (!cardId) return null
  const card = await Card.findById(cardId)
  if (!card) return null
  if (!canActOnUser(req.user, card.user)) return null
  return card
}

const searchCardDetail = async (req, res) => {
  try {
    await connectDB()

    const card = await findOwnedCard(req, req.query.cardId)
    if (!card) {
      return res.status(404).json({ message: 'Card not found' })
    }

    return res
      .status(200)
      .json({ message: 'Card details found', cardDetails: serializeCard(card) })
  } catch (error) {
    console.error('Error fetching card:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}

const createCardDetails = async (req, res) => {
  try {
    await connectDB()

    const existingCount = await Card.countDocuments({ user: req.user._id })
    if (existingCount >= MAX_CARDS_PER_USER) {
      return res.status(400).json({
        message: `You can save at most ${MAX_CARDS_PER_USER} cards`
      })
    }

    const { error, value } = prepareCardForStorage(req.body ?? {})
    if (error) {
      return res.status(400).json({ message: error })
    }

    const { street, city, state, zipCode, cardType, expiry } = req.body ?? {}

    const card = new Card({
      user: req.user._id, // never trust a user id from the request body
      cardNumber: value.cardNumber,
      fingerprint: value.fingerprint,
      lastFour: value.lastFour,
      expiry,
      cardType,
      street,
      city,
      state,
      zipCode
    })

    await card.save()

    return res.status(200).json({
      message: 'Success! Payment Card Created',
      card: serializeCard(card)
    })
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: 'That card is already saved' })
    }
    console.error('Error creating card:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}

const updateCardDetail = async (req, res) => {
  try {
    await connectDB()

    const card = await findOwnedCard(req, req.body?._id)
    if (!card) {
      return res.status(404).json({ message: 'Card not found' })
    }

    const { cardNumber, expiry, street, city, state, zipCode, cardType } =
      req.body ?? {}

    if (cardNumber) {
      const { error, value } = prepareCardForStorage({
        cardNumber,
        expiry: expiry ?? card.expiry
      })
      if (error) return res.status(400).json({ message: error })

      card.cardNumber = value.cardNumber
      card.fingerprint = value.fingerprint
      card.lastFour = value.lastFour
    }

    if (expiry !== undefined) card.expiry = expiry
    if (street !== undefined) card.street = street
    if (city !== undefined) card.city = city
    if (state !== undefined) card.state = state
    if (zipCode !== undefined) card.zipCode = zipCode
    if (cardType !== undefined) card.cardType = cardType

    await card.save()

    return res
      .status(200)
      .json({ message: 'Card Updated', card: serializeCard(card) })
  } catch (error) {
    console.error('Error updating card:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}

const deleteCardDetails = async (req, res) => {
  try {
    await connectDB()

    const card = await findOwnedCard(req, req.query.cardId)
    if (!card) {
      return res.status(404).json({ message: 'Card not available' })
    }

    await Card.deleteOne({ _id: card._id })
    return res.status(200).json({ message: 'Card Deleted' })
  } catch (error) {
    console.error('Error deleting card:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}

export default withAuth(handler)
