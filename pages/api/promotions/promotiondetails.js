import connectDB from '../../../src/lib/connectDB.js'
import Promotion from '../../../models/Promotion.js'
import { withAdmin } from '../../../src/lib/apiAuth'
import { stripHtml } from '../../../src/lib/sanitize'

/**
 * Promotion CRUD — administrators only.
 *
 * Every branch returns. The previous switch omitted `break` after POST/PUT/DELETE, so a
 * create request fell through into update and then delete, with each handler attempting to
 * write its own response.
 */
export default async function handler (req, res) {
  switch (req.method) {
    case 'GET':
      return withAdmin(searchPromotion)(req, res)
    case 'POST':
      return withAdmin(createPromotion)(req, res)
    case 'PUT':
      return withAdmin(updatePromotion)(req, res)
    case 'DELETE':
      return withAdmin(deletePromotion)(req, res)
    default:
      res.setHeader('Allow', ['GET', 'POST', 'PUT', 'DELETE'])
      return res.status(405).json({ message: 'Method not allowed' })
  }
}

/** Normalize and validate promotion input shared by create and update. */
const buildPromotionPayload = body => {
  const payload = {}

  if (body.name !== undefined) payload.name = stripHtml(body.name)
  if (body.description !== undefined) payload.description = stripHtml(body.description)
  if (body.code !== undefined) payload.code = stripHtml(body.code).toUpperCase()
  if (body.status !== undefined) payload.status = body.status
  if (body.selectedMovies !== undefined) payload.selectedMovies = body.selectedMovies
  if (body.promotionStartDate !== undefined) {
    payload.promotionStartDate = new Date(body.promotionStartDate)
  }
  if (body.promotionEndDate !== undefined) {
    payload.promotionEndDate = new Date(body.promotionEndDate)
  }

  if (body.discountRate !== undefined) {
    const rate = Number(body.discountRate)
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      return { error: 'Discount rate must be between 0 and 100' }
    }
    payload.discountRate = rate
  }

  if (
    payload.promotionStartDate &&
    payload.promotionEndDate &&
    payload.promotionEndDate < payload.promotionStartDate
  ) {
    return { error: 'Promotion end date must be after the start date' }
  }

  return { payload }
}

const searchPromotion = async (req, res) => {
  try {
    await connectDB()

    const { promotionId } = req.query
    const promotionDetails = await Promotion.findById(promotionId).lean()

    if (!promotionDetails) {
      return res.status(404).json({ message: 'Promotion not found' })
    }
    return res
      .status(200)
      .json({ message: 'Promotion details found', promotionDetails })
  } catch (error) {
    console.error('Error fetching promotion:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}

const createPromotion = async (req, res) => {
  try {
    await connectDB()

    const { payload, error } = buildPromotionPayload(req.body ?? {})
    if (error) return res.status(400).json({ message: error })

    const promotion = await new Promotion(payload).save()
    return res
      .status(200)
      .json({ message: 'Success! Promotion Created', promotion })
  } catch (error) {
    console.error('Error creating promotion:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}

const updatePromotion = async (req, res) => {
  try {
    await connectDB()

    const { _id } = req.body ?? {}
    if (!_id) {
      return res.status(400).json({ message: 'Promotion id is required' })
    }

    const { payload, error } = buildPromotionPayload(req.body ?? {})
    if (error) return res.status(400).json({ message: error })

    const promotion = await Promotion.findByIdAndUpdate(_id, payload, {
      new: true,
      runValidators: true
    })

    if (!promotion) {
      return res.status(404).json({ message: 'Promotion not found' })
    }
    return res.status(200).json({ message: 'Promotion Updated', promotion })
  } catch (error) {
    console.error('Error updating promotion:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}

const deletePromotion = async (req, res) => {
  try {
    await connectDB()

    const { promotionId } = req.query
    if (!promotionId) {
      return res.status(400).json({ message: 'promotionId is required' })
    }

    const promotion = await Promotion.findOneAndDelete({ _id: promotionId })
    if (!promotion) {
      return res.status(404).json({ message: 'Promotion not available' })
    }

    return res.status(200).json({ message: 'Promotion Deleted' })
  } catch (error) {
    console.error('Error deleting promotion:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}
