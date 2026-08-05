# E-Cinema Booking System

A full-stack cinema ticket-booking platform. Customers browse and filter movies, pick a showtime,
choose seats from an interactive seat map, allocate tiered tickets, apply promotion codes and check
out against a saved card. Administrators manage movies, showtimes, showrooms, promotions and users.

Built as a **5-person university team project**. See [Team and contributions](#team-and-contributions).

---

## Tech stack

Everything listed here is actually used by the code in this repository.

| Layer | Technology |
|---|---|
| Framework | **Next.js 15** (Pages Router) — serves both the React frontend and the API layer |
| UI | **React 18**, **Tailwind CSS 3**, **Headless UI**, **Heroicons** |
| Data fetching | **SWR** (10 custom hooks), **Axios** |
| Client state | **React Context API** (booking wizard + modal dispatch), `localStorage` persistence |
| Backend | **Next.js API Routes** (23 route files, 43 endpoints) |
| Database | **MongoDB** with **Mongoose 8** — 8 schemas, multi-document transactions |
| Auth | **Passport (local strategy)** + **@hapi/iron** sealed session cookies |
| Crypto | Node `crypto` — PBKDF2-SHA512 passwords, HMAC-SHA256 OTPs, AES-256-GCM field encryption |
| Email | **Nodemailer** over the **Brevo** SMTP relay |
| Rich text | **CKEditor 5** (admin movie descriptions), sanitized with **sanitize-html** |
| Dates | **Moment Timezone** (schedule logic is anchored to `America/New_York`) |
| Tests | **`node:test`** (built-in runner, no external test dependency) |

**Not used in this project**, despite being common in similar stacks: TypeScript, Redux, Express,
JWT, PostgreSQL, Docker, CI/CD, and any payment gateway. Payment is **simulated** — there is no
Stripe/PayPal integration and no real money moves.

---

## Requirements

- **Node.js 18+** (developed against Node 22/25)
- **MongoDB replica set** — required, not optional. Showtime scheduling uses multi-document
  transactions, which a standalone `mongod` cannot serve. MongoDB Atlas works out of the box.
- A **Brevo** (or other SMTP) account for transactional email

## Getting started

```bash
git clone https://github.com/venu284/Cinema-Booking-System.git
cd Cinema-Booking-System

npm install

cp .env.example .env.local   # then fill in the values
npm run dev                  # http://localhost:3000
```

`.env.example` documents all seven required variables and how to generate the secrets. The build
fails fast with a clear message if `DATABASE_URL` or `ENCRYPTION_KEY` is missing or malformed.

```bash
npm run build   # production build
npm start       # serve the production build
npm test        # run the scheduling test suite
```

---

## Architecture

```
Browser
  │
  ├─ 1. Page request ──────► getServerSideProps (19 pages)
  │                            · unseal session cookie (@hapi/iron)
  │  ◄── redirect or HTML ──   · redirect if unauthenticated / unverified
  │
  ├─ 2. SWR fetch ─────────► /pages/api/**  (23 files, 43 endpoints)
  │  ◄── JSON ─────────────   · withAuth / withAdmin guard
  │                            · connectDB() — globally cached connection
  │                            · Mongoose models ──► MongoDB (replica set)
  │
  └─ 3. Booking state in React Context, mirrored to localStorage
                                                 │
                              Nodemailer ────────┴──► Brevo SMTP
```

Authorization is enforced by `src/lib/apiAuth.js`. Route handlers never trust a user id from the
query string or body — identity always comes from the sealed session cookie.

---

## Core subsystem: showtime scheduling

The most substantial piece of engineering here. A showroom is a physical resource, so two movies
must never occupy overlapping time in the same room — and a showing's length is a property of the
*movie*, not the timing record.

`src/lib/scheduling.mjs`:

- Builds each showing's half-open interval `[start, end)` from its date, time and the movie's
  duration, anchored to `America/New_York` so results are stable across DST and server locales.
- Detects overlap with `aStart < bEnd && bStart < aEnd`. Half-open bounds make back-to-back
  showings legal: a film ending at 16:00 does not conflict with one starting at 16:00.
- Checks requested showtimes against the persisted schedule **and against each other**, so a single
  request cannot insert a self-conflicting pair.

`pages/api/movies/moviedetails.js` wraps this in a **MongoDB multi-document transaction**: the movie
document and all its timings commit together, and a conflict detected on the sixth of seven
showtimes rolls the movie back too, leaving no partial state.

The logic is covered by unit tests (`npm test`), including DST transitions, midnight-crossing
showings, boundary precision and intra-request conflicts.

---

## Features

**Customers** — browse and filter movies (title, genre, certificate, duration, date, status);
movie detail pages with cast, trailer and reviews; showtime selection; interactive 100-seat map with
per-showtime availability; tiered adult/child/senior tickets; promotion codes; saved cards (max 3);
booking confirmation and e-ticket email; booking history; cancellation with seat release; movie
reviews; profile and address management; email verification and password reset by one-time code.

**Administrators** — movie CRUD with rich-text descriptions and per-movie pricing; showtime
scheduling with automatic conflict prevention; showroom CRUD; user management (roles, account
status); promotion CRUD and opt-in campaign dispatch.

---

## Security

Security was hardened in a dedicated pass after the initial build. `SECURITY.md` documents each
issue, its impact and the fix.

Current posture:

- Session-based authentication with sealed, `httpOnly`, `sameSite` cookies and dual-TTL sessions
- Every state-changing endpoint requires a session; administrative endpoints require the admin role
- Passwords: PBKDF2-SHA512 with a per-user salt, rotated on change; constant-time comparison
- One-time codes: HMAC-SHA256 at rest, single-use, TTL-expired by the database
- Password reset is bound to possession of a valid one-time code
- Card numbers: AES-256-GCM with a per-record random IV; **CVV is never stored**; responses are masked
- Admin rich text is sanitized on write and on read before rendering
- Seat reservation uses an atomic conditional update, so a seat cannot be sold twice
- Order totals are computed server-side; clients cannot submit their own prices

**This is a learning project. Do not process real payment card data with it.**

---

## Testing

```bash
npm test
```

32 tests, run with the built-in `node:test` runner:

- **`test/scheduling.test.mjs`** (25) — interval construction, timezone and DST behavior, overlap
  boundary conditions, and conflict detection across persisted and in-request showtimes.
- **`test/sanitizeUser.test.mjs`** (7) — credential stripping, including an assertion that no
  password hash or salt survives into serialized output.

Other subsystems are not yet covered. The authorization guards are verified by inspection and a
production build, not by integration tests.

---

## Project layout

```
models/            8 Mongoose schemas
pages/             23 pages
pages/api/         23 API route files (43 endpoints)
src/components/    39 React components
src/context/       booking + modal context providers
src/hooks/         10 SWR data hooks
src/lib/           auth, authorization, crypto, scheduling, mail, promotions, sanitization
test/              node:test suites
```

---

## Team and contributions

Built by a team of 5 as a university software-engineering project.

**Venu Dattathreya Vemuru** — development lead. Owned the **showtime scheduling subsystem**
(interval-overlap conflict detection, timezone handling, and the transactional write path in
`src/lib/scheduling.mjs` and `pages/api/movies/moviedetails.js`), and led the security-hardening
pass documented in `SECURITY.md`.

Other subsystems were built collaboratively by the remaining team members.

> The initial commit imports the codebase in bulk, so per-file authorship is not recoverable from
> git history. This section records it explicitly instead.

---

## Status

Learning/portfolio project. Not deployed and not intended for production use.
