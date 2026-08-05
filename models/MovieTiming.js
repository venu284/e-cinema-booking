import mongoose from 'mongoose'

const movieTimingSchema = new mongoose.Schema(
  {
    date: {
      type: Date,
      required: true
    },
    time: {
      type: String,
      required: true
    },
    showroom: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'showrooms',
      required: true
    },
    movie: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'movies',
      required: true
    },
    seatsBooked: [
      {
        type: String
      }
    ]
  },
  { timestamps: true }
)

// A movie has at most one showing per date/time slot. Without this, two concurrent writes
// could create duplicate timing documents for the same showtime; seats claimed atomically
// on one document would then be invisible to the other, selling the same seat twice.
movieTimingSchema.index({ movie: 1, date: 1, time: 1 }, { unique: true })

// Supports the scheduling-conflict lookup, which queries all timings in a showroom.
movieTimingSchema.index({ showroom: 1 })

const MovieTiming =
  mongoose.models.movietimings ||
  mongoose.model('movietimings', movieTimingSchema)

export default MovieTiming
