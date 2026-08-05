import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildShowInterval,
  intervalsOverlap,
  findSchedulingConflict,
  toCalendarDate
} from '../src/lib/scheduling.mjs'

const SHOWROOM_A = '507f1f77bcf86cd799439011'
const SHOWROOM_B = '507f1f77bcf86cd799439012'

/** Convenience: a timing descriptor for the conflict finder. */
const timing = (time, durationMinutes, showroom = SHOWROOM_A, title = 'Movie') => ({
  date: '2025-09-01',
  time,
  showroom,
  durationMinutes,
  title
})

// ---------------------------------------------------------------------------
// toCalendarDate
// ---------------------------------------------------------------------------

test('toCalendarDate reduces a Date to a calendar day', () => {
  assert.equal(toCalendarDate(new Date('2025-09-01T00:00:00.000Z')), '2025-09-01')
})

test('toCalendarDate strips the time component from an ISO string', () => {
  // Regression: MovieTiming.date serializes as a full ISO string. Concatenating it with
  // a separate "HH:mm" field produced an unparseable value in the bookings list.
  assert.equal(toCalendarDate('2025-09-01T00:00:00.000Z'), '2025-09-01')
})

test('toCalendarDate passes through an already-plain date', () => {
  assert.equal(toCalendarDate('2025-09-01'), '2025-09-01')
})

// ---------------------------------------------------------------------------
// buildShowInterval
// ---------------------------------------------------------------------------

test('buildShowInterval derives end from start plus duration', () => {
  const { start, end } = buildShowInterval('2025-09-01', '14:00', 120)
  assert.equal(start.format('HH:mm'), '14:00')
  assert.equal(end.format('HH:mm'), '16:00')
})

test('buildShowInterval anchors to America/New_York regardless of server locale', () => {
  const { start } = buildShowInterval('2025-09-01', '14:00', 90)
  assert.equal(start.tz(), 'America/New_York')
  // September 1 is EDT (UTC-4), so 14:00 local is 18:00 UTC.
  assert.equal(start.clone().utc().format('HH:mm'), '18:00')
})

test('buildShowInterval handles a showing that crosses midnight', () => {
  const { start, end } = buildShowInterval('2025-09-01', '23:00', 150)
  assert.equal(start.format('YYYY-MM-DD HH:mm'), '2025-09-01 23:00')
  assert.equal(end.format('YYYY-MM-DD HH:mm'), '2025-09-02 01:30')
})

test('buildShowInterval spans the spring-forward DST gap correctly', () => {
  // 2025-03-09 02:00 EST -> 03:00 EDT. A 120-minute show starting 01:30 ends at 04:30
  // wall-clock, not 03:30, because one hour does not exist locally.
  const { start, end } = buildShowInterval('2025-03-09', '01:30', 120)
  assert.equal(start.format('HH:mm'), '01:30')
  assert.equal(end.format('HH:mm'), '04:30')
  assert.equal(end.diff(start, 'minutes'), 120)
})

test('buildShowInterval rejects an unparseable time', () => {
  assert.throws(() => buildShowInterval('2025-09-01', 'not-a-time', 120), /Invalid showtime/)
})

test('buildShowInterval rejects a missing or non-positive duration', () => {
  assert.throws(() => buildShowInterval('2025-09-01', '14:00', undefined), /Invalid movie duration/)
  assert.throws(() => buildShowInterval('2025-09-01', '14:00', 0), /Invalid movie duration/)
  assert.throws(() => buildShowInterval('2025-09-01', '14:00', -30), /Invalid movie duration/)
})

// ---------------------------------------------------------------------------
// intervalsOverlap
// ---------------------------------------------------------------------------

const iv = (startTime, duration) => buildShowInterval('2025-09-01', startTime, duration)

test('intervalsOverlap detects a partial overlap in either direction', () => {
  assert.equal(intervalsOverlap(iv('14:00', 120), iv('15:00', 120)), true)
  assert.equal(intervalsOverlap(iv('15:00', 120), iv('14:00', 120)), true)
})

test('intervalsOverlap detects full containment in either direction', () => {
  assert.equal(intervalsOverlap(iv('14:00', 240), iv('15:00', 60)), true)
  assert.equal(intervalsOverlap(iv('15:00', 60), iv('14:00', 240)), true)
})

test('intervalsOverlap detects identical intervals', () => {
  assert.equal(intervalsOverlap(iv('14:00', 120), iv('14:00', 120)), true)
})

test('intervalsOverlap permits back-to-back showings (half-open boundary)', () => {
  // 14:00-16:00 then 16:00-18:00 must be legal: the first has ended when the second starts.
  assert.equal(intervalsOverlap(iv('14:00', 120), iv('16:00', 120)), false)
})

test('intervalsOverlap returns false for clearly disjoint intervals', () => {
  assert.equal(intervalsOverlap(iv('10:00', 60), iv('14:00', 60)), false)
})

test('intervalsOverlap detects a one-minute encroachment', () => {
  // Boundary precision: ending 16:00, next starting 15:59 must conflict.
  assert.equal(intervalsOverlap(iv('14:00', 120), iv('15:59', 60)), true)
})

// ---------------------------------------------------------------------------
// findSchedulingConflict
// ---------------------------------------------------------------------------

test('findSchedulingConflict returns null for a valid schedule', () => {
  const conflict = findSchedulingConflict(
    [timing('18:00', 90)],
    [timing('14:00', 120, SHOWROOM_A, 'Existing')]
  )
  assert.equal(conflict, null)
})

test('findSchedulingConflict flags an overlap with an existing showing', () => {
  const conflict = findSchedulingConflict(
    [timing('15:00', 90)],
    [timing('14:00', 120, SHOWROOM_A, 'Existing Movie')]
  )
  assert.notEqual(conflict, null)
  assert.match(conflict.message, /Existing Movie/)
  assert.match(conflict.message, /14:00/)
})

test('findSchedulingConflict ignores showings in a different showroom', () => {
  const conflict = findSchedulingConflict(
    [timing('14:00', 120, SHOWROOM_A)],
    [timing('14:00', 120, SHOWROOM_B, 'Other Room')]
  )
  assert.equal(conflict, null)
})

test('findSchedulingConflict accounts for the EXISTING movie duration, not the new one', () => {
  // A 30-minute new show at 17:00 looks free unless the existing 14:00 show's own
  // 240-minute runtime is resolved — this is why the route must join back to Movie.
  const conflict = findSchedulingConflict(
    [timing('17:00', 30)],
    [timing('14:00', 240, SHOWROOM_A, 'Long Movie')]
  )
  assert.notEqual(conflict, null)
  assert.match(conflict.message, /Long Movie/)
})

test('findSchedulingConflict detects two requested showtimes overlapping EACH OTHER', () => {
  // Regression: the original implementation compared requested timings only against the
  // persisted schedule, so a single request could insert a self-conflicting pair.
  const conflict = findSchedulingConflict(
    [timing('14:00', 120), timing('15:00', 120)],
    []
  )
  assert.notEqual(conflict, null)
  assert.equal(conflict.requested.time, '15:00')
})

test('findSchedulingConflict allows back-to-back requested showtimes', () => {
  const conflict = findSchedulingConflict(
    [timing('14:00', 120), timing('16:00', 120), timing('18:00', 120)],
    []
  )
  assert.equal(conflict, null)
})

test('findSchedulingConflict handles existing timings stored as Date objects', () => {
  const conflict = findSchedulingConflict(
    [{ date: '2025-09-01', time: '15:00', showroom: SHOWROOM_A, durationMinutes: 90, title: 'New' }],
    [{
      date: new Date('2025-09-01T00:00:00.000Z'),
      time: '14:00',
      showroom: SHOWROOM_A,
      durationMinutes: 120,
      title: 'Stored As Date'
    }]
  )
  assert.notEqual(conflict, null)
  assert.match(conflict.message, /Stored As Date/)
})

test('findSchedulingConflict compares ObjectId-like showrooms by value, not reference', () => {
  const conflict = findSchedulingConflict(
    [{ ...timing('15:00', 90), showroom: { toString: () => SHOWROOM_A } }],
    [timing('14:00', 120, SHOWROOM_A, 'Existing')]
  )
  assert.notEqual(conflict, null)
})

test('findSchedulingConflict reports the first conflict encountered', () => {
  const conflict = findSchedulingConflict(
    [timing('09:00', 60), timing('15:00', 90)],
    [timing('14:00', 120, SHOWROOM_A, 'Afternoon Show')]
  )
  assert.equal(conflict.requested.time, '15:00')
  assert.match(conflict.message, /Afternoon Show/)
})

test('findSchedulingConflict handles an empty request set', () => {
  assert.equal(findSchedulingConflict([], [timing('14:00', 120)]), null)
})
