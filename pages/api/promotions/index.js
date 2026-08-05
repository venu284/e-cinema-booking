import connectDB from '../../../src/lib/connectDB.js'
import Promotion from '../../../models/Promotion.js'
import User from '../../../models/User.js'
import { withAuth, withAdmin } from '../../../src/lib/apiAuth'
import { sendMail, emailLayout } from '../../../src/lib/mailer'

export default async function handler (req, res) {
  switch (req.method) {
    case 'GET':
      return withAuth(searchAllPromotions)(req, res)
    case 'POST':
      return withAdmin(sendPromotion)(req, res)
    default:
      res.setHeader('Allow', ['GET', 'POST'])
      return res.status(405).json({ message: 'Method not allowed' })
  }
}

const searchAllPromotions = async (req, res) => {
  try {
    await connectDB()

    // Non-administrators only ever see published promotions.
    const filter = req.user.category === 'admin' ? {} : { status: 'Public' }

    const details = await Promotion.find(filter).sort({ createdAt: -1 }).lean()

    if (details.length === 0) {
      return res.status(404).json({ message: 'Promotions not found', details: [] })
    }
    return res.status(200).json({ message: 'Promotions Found', details })
  } catch (error) {
    console.error('Error listing promotions:', error.message)
    return res.status(500).json({ message: 'Internal server error' })
  }
}

/**
 * Dispatch a promotion to every opted-in subscriber.
 *
 * `isSent` guards against a double send. It is claimed with a conditional update before
 * any mail goes out, so two concurrent requests cannot both pass the check and each
 * deliver the campaign.
 */
const sendPromotion = async (req, res) => {
  try {
    await connectDB()

    const { promotionId } = req.body ?? {}
    if (!promotionId) {
      return res
        .status(400)
        .json({ success: false, message: 'Promotion ID is required' })
    }

    const promotion = await Promotion.findOneAndUpdate(
      { _id: promotionId, isSent: { $ne: true } },
      { isSent: true },
      { new: true }
    ).populate('selectedMovies', 'title')

    if (!promotion) {
      const exists = await Promotion.exists({ _id: promotionId })
      return res.status(exists ? 400 : 404).json({
        success: false,
        message: exists
          ? 'Promotion has already been sent'
          : 'Promotion not found'
      })
    }

    const users = await User.find({ enabledPromotions: true })
      .select('email firstName')
      .lean()

    const movieTitles = (promotion.selectedMovies ?? [])
      .map(movie => movie.title)
      .join(', ')

    let delivered = 0
    for (const user of users) {
      const ok = await sendMail({
        to: user.email,
        subject: `New Promotion: ${promotion.name}`,
        html: emailLayout(
          'Exciting New Promotion!',
          `<p style="color:#555;font-size:16px;line-height:1.6;">
             Hello <strong>${user.firstName ?? 'there'}</strong>,
           </p>
           <p style="color:#555;font-size:16px;line-height:1.6;">${promotion.description}</p>
           <div style="background-color:#fff3cd;padding:15px;border-left:6px solid #ffeeba;margin:20px 0;">
             <p style="color:#856404;font-size:16px;margin:0;">
               Use code <strong>"${promotion.code}"</strong> for
               <strong>${promotion.discountRate}% off</strong>${movieTitles ? ` on: <strong>${movieTitles}</strong>` : ''}.
             </p>
           </div>
           <p style="color:#555;font-size:16px;line-height:1.6;">
             Valid ${new Date(promotion.promotionStartDate).toLocaleDateString()} –
             ${new Date(promotion.promotionEndDate).toLocaleDateString()}.
           </p>`
        )
      })
      if (ok) delivered += 1
    }

    return res.status(200).json({
      success: true,
      message: `Promotion sent to ${delivered} of ${users.length} subscriber(s)`
    })
  } catch (error) {
    console.error('Error sending promotion:', error.message)
    return res.status(500).json({ success: false, message: 'Server error' })
  }
}
