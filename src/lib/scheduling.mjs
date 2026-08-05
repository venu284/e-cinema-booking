import moment from 'moment-timezone'

/**
 * Showtime scheduling: interval construction and conflict detection.
 *
 * Extracted from pages/api/movies/moviedetails.js so the conflict rules can be unit
 * tested without a database. The API route is now a thin transactional wrapper around
 * these pure functions.
 */

export const DEFAULT_TIMEZONE = 'America/New_York'

/**
 * Accepted showtime formats, matched strictly.
 *
 * Strict matching matters: moment's lenient mode coerces values like "not-a-time" into a
 * valid moment, which would silently schedule a showing at an arbitrary instant instead of
 * rejecting bad input.
 */
export const DATETIME_FORMATS = ['YYYY-MM-DD HH:mm', 'YYYY-MM-DD H:mm']
export const DATETIME_FORMAT = DATETIME_FORMATS[0]

/**
 * Normalize a stored date (Date object or ISO string) to a calendar day, so it can be
 * recombined with a separate "HH:mm" time field.
 *
 * MovieTiming stores `date` as a Date and `time` as a string; naively concatenating an
 * ISO timestamp with a time produces an unparseable value.
 */
export function toCalendarDate (date) {
  if (date instanceof Date) return date.toISOString().split('T')[0]
  if (typeof date === 'string') return date.split('T')[0]
  return String(date)
}

/**
 * Build the half-open [start, end) interval a showing occupies, anchored in `timezone`
 * so results are stable across DST boundaries and server locales.
 */
export function buildShowInterval (
  date,
  time,
  durationMinutes,
  timezone = DEFAULT_TIMEZONE
) {
  const start = moment.tz(
    `${toCalendarDate(date)} ${time}`,
    DATETIME_FORMATS,
    true, // strict: reject anything not matching a listed format outright
    timezone
  )

  if (!start.isValid()) {
    throw new Error(`Invalid showtime: "${toCalendarDate(date)} ${time}"`)
  }

  const duration = Number(durationMinutes)
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`Invalid movie duration: ${durationMinutes}`)
  }

  return { start, end: start.clone().add(duration, 'minutes') }
}

/**
 * Half-open interval overlap: [aStart, aEnd) intersects [bStart, bEnd).
 *
 * Half-open semantics mean a showing that ends exactly when the next begins does NOT
 * conflict — back-to-back scheduling in one showroom is legal and intentional.
 */
export function intervalsOverlap (a, b) {
  return a.start.isBefore(b.end) && b.start.isBefore(a.end)
}

/**
 * Find the first scheduling conflict for a set of requested showtimes.
 *
 * Checks requested timings against both the already-persisted schedule AND against each
 * other — a single request containing two overlapping showtimes in the same showroom is
 * itself a conflict, which the original implementation did not detect.
 *
 * @param requested  [{ date, time, showroom, durationMinutes, title }]
 * @param existing   [{ date, time, showroom, durationMinutes, title }]
 * @returns null when the schedule is valid, otherwise a descriptive conflict object
 */
export function findSchedulingConflict (
  requested,
  existing,
  timezone = DEFAULT_TIMEZONE
) {
  const accepted = []

  for (const candidate of requested) {
    const candidateInterval = buildShowInterval(
      candidate.date,
      candidate.time,
      candidate.durationMinutes,
      timezone
    )

    const sameShowroom = item =>
      String(item.showroom) === String(candidate.showroom)

    for (const other of [...existing.filter(sameShowroom), ...accepted.filter(sameShowroom)]) {
      const otherInterval =
        other.interval ??
        buildShowInterval(
          other.date,
          other.time,
          other.durationMinutes,
          timezone
        )

      if (intervalsOverlap(candidateInterval, otherInterval)) {
        return {
          requested: candidate,
          conflictsWith: other,
          message:
            `Showroom is already booked for another movie ` +
            `(${other.title ?? 'Unknown'}) from ${otherInterval.start.format('HH:mm')} ` +
            `on ${otherInterval.start.format('ddd MMM DD YYYY')}.`
        }
      }
    }

    accepted.push({ ...candidate, interval: candidateInterval })
  }

  return null
}
