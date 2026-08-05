# Security Hardening Record

This document records a security and correctness audit of the E-Cinema Booking System and the
remediation that followed. It is written for reviewers of this repository: each entry states what
was wrong, what an attacker or user could actually do, and what changed.

The audit examined all 23 API route files, 8 data models, and the page-level rendering paths.
Two defects were reproduced with runnable snippets before being fixed.

**Scope note:** this is a university team project. It is not deployed and must not be used to handle
real payment card data.

---

## Summary

| # | Issue | Severity | Status |
|---|---|---|---|
| 1 | Password reset allowed account takeover | Critical | Fixed |
| 2 | 22 of 23 API route files had no authorization | Critical | Fixed |
| 3 | Unauthenticated endpoint returned all decrypted card data | Critical | Fixed |
| 4 | Privilege escalation via unguarded profile update | Critical | Fixed |
| 5 | Password hash and salt leaked into client-visible HTML | High | Fixed |
| 6 | Stored XSS via unsanitized admin rich text | High | Fixed |
| 7 | Seat booking race condition (TOCTOU) | High | Fixed |
| 8 | Order totals were supplied by the client | High | Fixed |
| 9 | CVV was persisted (PCI-DSS violation) | High | Fixed |
| 10 | AES used a static, reused initialization vector | Medium | Fixed |
| 11 | Review endpoint trusted a client-supplied author id | Medium | Fixed |
| 12 | Booking cancellation had no ownership check | Medium | Fixed |
| 13 | User-enumeration via password-reset response | Low | Fixed |
| 14 | One-time codes logged in plaintext | Low | Fixed |
| 15 | `GET /api/user` leaked hash and salt on every page | High | Fixed |
| 16 | Booking auto-created unscheduled showtimes, re-opening the seat race | High | Fixed |

Correctness defects found in the same pass are listed under [Correctness fixes](#correctness-fixes).

---

## 1. Password reset allowed account takeover — Critical

**Before.** `PUT /api/auth/forgotpassword` read `email` and `password` from the **query string** and
reset the account immediately. The one-time-code steps existed but nothing bound them to this
request — no code, no reset token, no session was checked.

```
PUT /api/auth/forgotpassword?email=victim@example.com&password=whatever
```

Knowing only an email address was enough to take over any account, including an administrator's.
Credentials also landed in server logs and browser history via the URL.

**After.** The reset accepts `email`, `otp` and `password` in the **request body**. The code is
verified and consumed atomically with the password change; a code cannot be replayed. New passwords
must meet a minimum length. `src/lib/otp.js` centralizes generation, hashing and single-use
consumption.

---

## 2. Missing authorization across the API — Critical

**Before.** Only `pages/api/user/index.js` resolved a session. The other 22 route files performed no
authentication or authorization at all. An anonymous client could create, edit and delete movies,
showrooms and promotions; list every user; delete any user; and dispatch email campaigns.

Page-level `getServerSideProps` guards protected the UI, but not the data behind it — a distinction
that is easy to miss and was the root cause of several issues below.

**After.** `src/lib/apiAuth.js` provides `withAuth(handler, { role, verified })` and `withAdmin`.
Every state-changing endpoint is wrapped. Handlers receive `req.user` from the sealed session cookie
and **never** read a user id from the query string or body. Deactivated accounts fail the guard.

---

## 3. Unauthenticated endpoint returned all decrypted card data — Critical

**Before.** `GET /api/card` required no authentication and returned **every card record in the
database with the card number and CVV decrypted**. The AES encryption was fully negated by the
endpoint that reversed it for anyone who asked.

**After.** Administrator-only, and card numbers are never returned in plaintext. All card responses
go through `serializeCard()`, which emits only a masked value and the last four digits.

---

## 4. Privilege escalation via profile update — Critical

**Before.** `PUT /api/user/userdetails` copied `category` (`'user' | 'admin'`) and `status` straight
from the request body, with no authentication and no field allow-listing:

```
PUT /api/user/userdetails?userId=<self>   { "profile": { "category": "admin" } }
```

Any caller could promote themselves to administrator.

**After.** Authentication required; users may update only their own profile. Non-privilege fields go
through an explicit allow-list. `category` and `status` are applied only for an administrator, an
administrator cannot change their own role (which could strip the last admin), and a non-admin
attempting to set either receives 403.

---

## 5. Password hash and salt leaked into page HTML — High

**Before.** `pages/movieoverview/[id]/index.js` and `pages/auth/verify.js` returned
`user: JSON.parse(JSON.stringify(user))` from `getServerSideProps`. `findUser` applied no field
projection, so the whole Mongoose document — `hash` and `salt` included — was serialized into
`__NEXT_DATA__` and shipped in the HTML.

Reproduced: serializing a user document yields keys
`firstName, lastName, email, hash, salt, category, _id`, with both credential fields readable. Any
visitor could view source on a movie page and take the PBKDF2 hash and salt for offline cracking.

**After.** `sanitizeUser()` strips `hash`, `salt` and `__v` before anything reaches page props. User
listing and lookup queries additionally use `.select('-hash -salt')`, so credential material never
enters application memory on those paths.

The same leak existed on a second, higher-traffic path that the first pass missed: `GET /api/user`
returned the raw document, and `useUser()` calls it from `_app.js` on **every page**. It is now
sanitized too. `sanitizeUser` lives in `src/lib/sanitizeUser.mjs` and is covered by 7 unit tests,
including an assertion that no credential material survives into the serialized output.

---

## 6. Stored XSS via admin rich text — High

**Before.** Movie descriptions are authored in CKEditor and rendered with
`dangerouslySetInnerHTML`, unsanitized. Chained with issue #2 — movie creation was unauthenticated —
**any anonymous user could persist arbitrary JavaScript that then executed for every visitor.**

**After.** Descriptions are sanitized with `sanitize-html` against a tag/attribute allow-list on
write, and re-sanitized on read so records created before the fix are also safe. Only `http`,
`https` and `mailto` URLs survive, so `javascript:` and `data:` URIs are stripped. Free-text fields
elsewhere pass through `stripHtml()`.

---

## 7. Seat booking race condition — High

**Before.** `createSeatBooking` read `movieTiming.seatsBooked`, compared in application code, then
wrote — with no transaction and no unique index. Two concurrent requests for the same seat could
both pass the check and both create bookings marked `'Paid'`. `$addToSet` then silently collapsed
the duplicate, so the seat was sold twice with no error surfaced to anyone.

Notably, the movie-scheduling path in the same codebase *did* use a transaction; the booking path
did not.

**After.** The guard and the write are a single atomic conditional update:

```js
MovieTiming.findOneAndUpdate(
  { movie, date, time, seatsBooked: { $nin: requestedSeats } },
  { $addToSet: { seatsBooked: { $each: requestedSeats } } },
  { new: true }
)
```

MongoDB evaluates the filter and applies the update atomically on one document, so exactly one of
two racing requests succeeds; the loser receives 409 naming the taken seats. If the booking write
subsequently fails, a compensating update releases the claimed seats rather than stranding them.

Two further gaps in the same path were closed. The booking handler used to **create the showtime on
demand** if it did not exist, which invented showings that were never scheduled and produced
`movietimings` records with no `showroom` — a field the schema marks required. Worse, that upsert
reintroduced the race at a different level: without a uniqueness constraint, two concurrent
first-bookings could each insert their own timing document and each atomically claim the same seat
on a different record. Bookings now require an existing scheduled showtime (404 otherwise), and
`movietimings` carries a unique index on `(movie, date, time)` so duplicate showtime documents
cannot exist at all.

---

## 8. Order totals were supplied by the client — High

**Before.** The checkout page computed `totalPrice`, `discountAmount` and `totalPriceBeforeDiscount`
in the browser and POSTed them; the server stored the submitted values verbatim. A crafted request
could book any number of seats for any amount, including zero.

**After.** The client sends only seats, ticket counts, movie/showtime and a card id. The server
loads the movie's own `ticketPrices`, re-validates the promotion code, and computes every monetary
value itself. Ticket counts must equal the number of selected seats, and seat identifiers are
validated against the real seat layout.

---

## 9. CVV was persisted — High

**Before.** `models/PaymentCard.js` stored the CVV (encrypted). Retaining the card verification value
after authorization is prohibited by PCI-DSS **regardless of encryption**.

**After.** The field is removed from the schema, from both card forms, and from every response. A
`lastFour` field supports card labelling in the UI without decrypting anything.

---

## 10. Static, reused AES initialization vector — Medium

**Before.** The IV was a single environment variable reused for every encryption. AES-CBC with a
fixed IV is deterministic: identical card numbers produced identical ciphertext, leaking equality
between records without the key.

**After.** AES-256-GCM with a fresh random 96-bit IV per encryption, stored alongside the ciphertext
as `iv:tag:ciphertext`. GCM's authentication tag means tampered ciphertext is rejected rather than
silently decrypting to garbage. The key is validated to be exactly 32 bytes at use, failing fast
instead of throwing an opaque error later.

Randomizing the IV had a consequence worth noting: duplicate detection can no longer key on the
ciphertext, because the same card now encrypts differently every time and a unique index over it
would never collide. Cards therefore also store a deterministic HMAC-SHA256 `fingerprint` of the
digits, and uniqueness is enforced on `(user, fingerprint)`. The fingerprint is keyed on a server
secret, so it identifies a repeated card without being reversible by anyone who obtains the database.

---

## 11. Review endpoint trusted a client-supplied author — Medium

**Before.** `POST /api/reviews` saved `req.body` wholesale, including the `user` field. Anyone could
post unlimited reviews attributed to any account, for any movie, without having seen it.

**After.** The author is the session user. A user may review a given movie only once, and only if
they have actually booked it. Ratings are bounds-checked and comments are stripped of markup.
Listing another user's reviews requires being that user or an administrator.

---

## 12. Booking cancellation had no ownership check — Medium

**Before.** `DELETE /api/bookings/[id]` deleted whatever booking id it was given, with no
authentication — any caller could cancel anyone's booking. The 60-minute cancellation cutoff existed
only as a hidden button in the UI.

**After.** Authentication required, ownership enforced (administrators may act on any booking), and
the cutoff is enforced server-side.

---

## 13. User enumeration — Low

**Before.** Requesting a reset code for an unregistered address returned `404 "Details not found"`,
while a registered one returned 200 — a reliable oracle for which emails have accounts.

**After.** Both cases return the same 200 response and message.

---

## 14. One-time codes logged in plaintext — Low

**Before.** Generated codes were written to the server log with `console.log` in two routes.
Anyone with log access could complete a verification or reset for another user.

**After.** Removed. Debug logging was cleared across the codebase; genuine error paths use
`console.error` with the message rather than the full object.

---

## Correctness fixes

Found during the same pass. These are not security issues but several were user-visible breakage.

- **Booking funnel crashed on first render.** `checkout.js` and `Summary.js` destructured
  `movieDetails: { ticketPrices }` from a SWR hook whose `data` is `undefined` until the first fetch
  resolves. Reproduced: `TypeError: Cannot read properties of undefined (reading 'ticketPrices')`.
  Both steps of the purchase flow threw before any loading state could render. Now guarded.
- **Every loading state was dead code.** All 10 hooks return `isLoading`, but consumers destructured
  `loading` — permanently `undefined`. This also masked the crash above, since the guard that would
  have prevented it never ran. Consumers now use `isLoading`.
- **`<Loader>` used without an import** in `checkout.js` — a latent `ReferenceError`, reachable only
  once the loading branch above was fixed. Imported.
- **Switch fall-through in two API routes.** `movies/moviedetails.js` and
  `promotions/promotiondetails.js` had four `case` labels and one `break`, so a POST ran create, then
  update, then delete, each trying to send its own response (`ERR_HTTP_HEADERS_SENT`). Every branch
  now returns.
- **"Resend OTP" always 404'd** — it posted to `/api/send-otp`, which does not exist; the route is
  `/api/auth/verify/send-otp`.
- **OTP send reported failure on success.** The endpoint returned no `success` field while the UI
  branched on it, so the error path ran even when the code was delivered.
- **Marketing opt-in was silently discarded at signup** — `createUser` set `promotions`, but the
  schema field is `enabledPromotions`.
- **Ticket prices were typed `String`** while being used in arithmetic. Multiplication coerced, but
  addition would have concatenated. Now `Number`.
- **No cascade deletes.** Deleting a movie orphaned its timings, bookings and reviews; updating one
  destroyed and recreated timings with new `_id`s, orphaning bookings that referenced them. Deletes
  now cascade, deletion is refused while bookings exist, and updates preserve booked timings.
- **Showroom deletion** is refused while showtimes are scheduled in it.
- **Timezone parse mismatch** in the bookings list: an ISO date string was concatenated with a
  separate time and parsed as `'YYYY-MM-DD HH:mm'`, producing invalid dates. Display also used
  `HH:mm A`, mixing a 24-hour clock with a meridiem token ("19:30 PM"). Both fixed.
- **Lenient date parsing** accepted unparseable showtimes and coerced them to arbitrary instants.
  Parsing is now strict.
- **Intra-request scheduling conflicts were undetected** — a single request could insert two
  overlapping showtimes into one showroom. Now checked.
- **Unbound `error` in a catch block** in `navbar.js` (`} catch {` then `console.log(error)`).
- **Invalid DOM props** — a `<button>` carrying `href` and `legacyBehavior`.
- **Duplicate Mongoose index** on `users.email`, warned on every boot.
- **Global unique index on `cardNumber`** meant a card could never be saved by two different people.
  Now unique per `(user, cardNumber)`.
- **Dead code removed** — `getBookingDatePassed` was never imported and logged on every call.
- **`alert()` replaced with toast notifications**, matching the rest of the app.
- **Four unused dependencies removed** (`uuid`, `sib-api-v3-sdk`, `lodash.debounce`,
  `lodash.isequal`), reducing First Load JS from 210 kB to 153 kB.

---

## Verification

```bash
npm test        # 32 tests: 25 scheduling, 7 credential sanitization
npm run build   # production build — exits 0
```

The two reproduced defects were each confirmed with a standalone snippet before and after the fix:
the first-render `TypeError` (crashed, now returns a loading state) and the hash/salt serialization
(leaked both fields, now stripped — with the assertion promoted into the test suite).

## Known limitations

- Test coverage is limited to the scheduling subsystem and credential sanitization; the API layer
  has no automated tests, so the authorization guards are verified by inspection rather than by
  integration tests.
- The fixes were verified by unit test, static inspection and a successful production build. They
  were **not** exercised against a running MongoDB replica set, so the transactional and atomic-claim
  paths have not been observed end to end.
- There is no rate limiting on authentication or one-time-code endpoints.
- There is no CSRF token; the session cookie relies on `sameSite: 'lax'`.
- Payment is simulated. No gateway, no tokenization, no real authorization.
- Card data encryption uses a single application-level key with no rotation mechanism.
