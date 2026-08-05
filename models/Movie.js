import mongoose from 'mongoose'

const movieSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true
    },
    cast: [
      {
        name: {
          type: String,
          required: true,
          trim: true
        },
        value: {
          type: String,
          required: true,
          trim: true
        }
      }
    ],
    description: {
      type: String,
      required: true,
      trim: true
    },
    image: String,
    trailer: String,
    movieStartDate: {
      type: Date,
      required: true
    },
    movieEndDate: {
      type: Date,
      required: true
    },
    genre: {
      type: [String]
    },
    duration: {
      type: Number,
      min: 1
    },
    status: {
      type: String
    },
    certificate: {
      type: String
    },
    // Stored as Number: these values are multiplied by ticket counts to compute an order
    // total. As Strings they coerced silently under `*` but would have concatenated under
    // `+`, and a non-numeric value produced NaN prices with no error.
    ticketPrices: {
      adult: {
        type: Number,
        min: 0,
        default: 0
      },
      child: {
        type: Number,
        min: 0,
        default: 0
      },
      senior: {
        type: Number,
        min: 0,
        default: 0
      }
    }
  },
  { timestamps: true }
)

const Movie = mongoose.models.movies || mongoose.model('movies', movieSchema)

export default Movie
