# SewaLapang

A booking app for a sports venue (futsal, badminton, basketball and a multipurpose room): customers see every court's free hours on one screen and book in a minute; the admin confirms payments at the desk, records walk-ins and phone bookings, and follows revenue and occupancy on a dashboard.

**Stack:** Go · PostgreSQL · React · TypeScript · Tailwind CSS · Playwright · Docker · GitHub Actions

> **Live demo:** _add your Vercel URL here after deploying_ · customer `rina@sewalapang.test` / admin `admin@sewalapang.test`, password `demo12345` (one-click buttons on the sign-in page)

The interface is in Indonesian, the language of its users. The code and documentation are in English.

![Schedule with a selection](docs/screenshots/01-schedule.png)

## Features

**Customer (Pelanggan)**
- One schedule for all courts and hours, 14 days ahead (any date up to 30 days with the date picker), filtered by sport. Each cell shows the price for that hour; peak hours (weekdays from 17.00, all day at weekends) are marked.
- Pick an hour, extend it to up to 4 hours with + / −, see the total and how it splits into normal and peak hours, then book.
- Guests can browse and pick a slot; signing in keeps the selection (it lives in the URL).
- A new booking is **held for 60 minutes** while the customer pays at the desk, with a live countdown. Unpaid holds expire and the slot is released.
- My bookings: upcoming and history, booking code like `SL-KM3F5U`, cancel up to 24 hours before the start.
- Works on a phone: the grid becomes a list per court.

**Admin**
- The same schedule with the booker's name in each cell; click a booking to confirm payment or cancel it.
- Walk-in and phone bookings: enter the name (and phone), saved as paid. The admin may also book the hour in progress.
- Booking list with search (code, name, phone), status, date range and court filters, all kept in the URL.
- Courts: add and edit, normal and peak price per hour, deactivate.
- Dashboard: revenue, paid bookings, occupancy and cancellations versus the previous period, a daily revenue chart (with a table view), a day × hour occupancy heatmap, and occupancy and revenue per court.

| Booking | Dashboard |
|---|---|
| ![Booking detail](docs/screenshots/02-booking.png) | ![Dashboard](docs/screenshots/05-dashboard.png) |
| **Admin schedule** | **Phone** |
| ![Admin schedule](docs/screenshots/06-admin-schedule.png) | ![Phone](docs/screenshots/08-mobile.png) |

## How double booking is prevented

A booking app must never sell the same hour twice, even when two people press "Pesan" at the same moment. The rule is enforced by **PostgreSQL itself**, not by a check in the application:

```sql
CREATE EXTENSION btree_gist;

ALTER TABLE bookings ADD CONSTRAINT bookings_no_overlap
  EXCLUDE USING gist (court_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)
  WHERE (status IN ('pending', 'confirmed'));
```

1. Two active bookings on the same court whose time ranges overlap (`&&`) cannot both exist. The range is half-open (`[)`), so 16.00–18.00 and 18.00–19.00 are both allowed.
2. Cancelled and expired bookings are outside the `WHERE`, so their hours become free again without deleting history.
3. The API inserts and lets the database decide. A violation (`23P01`) becomes `409 slot_taken`; the schedule refreshes and tells the customer someone else was faster.
4. A "check then insert" in Go would have a race window between the check and the insert. The constraint has none, and it also protects bookings made by the admin, scripts or future features.
5. Bookings for the same court are queued with a short per-court lock (`pg_advisory_xact_lock`). The constraint does not need it to stay correct, but without it two overlapping inserts at the same instant can **deadlock** while the constraint is checked; PostgreSQL then aborts one after a one-second wait. The concurrency test found this (see the test plan, D-06).

Other rules live in the same place as the data they protect:
- **Prices come from the server.** The request has only court, date, start hour and duration; a request with a price field is rejected (`400`).
- **At most 3 unpaid bookings per customer**, so nobody can hold the whole evening without paying. Counted under a per-user advisory lock (`pg_advisory_xact_lock`) so parallel requests cannot slip past the limit.
- **Holds expire** at 60 minutes (or at the start time, whichever is first). Expired holds are released before every read and every new booking, and by a one-minute background job.

An integration test sends **20 customers at the same court in 3 rounds of overlapping times** and checks that no two active bookings overlap.

## Testing

| Layer | Tool | What it covers |
|---|---|---|
| Unit | Go `testing` | Opening hours, peak pricing, 30-day and 4-hour limits, cancel rules, phone normalisation, validation, JWT, bcrypt |
| API integration | Go `testing` + real PostgreSQL | Booking flow and privacy, **no double booking under concurrency**, hold expiry, cancel rules, pending limit, validation, reports, CORS |
| API contract | Postman collection ([docs/](docs/SewaLapang.postman_collection.json)) | 24 requests, 24 assertions incl. negative cases (400/401/403/409/422) |
| End-to-end | Playwright (TypeScript) | Sign up and sign in, roles, selection kept through sign-in, booking and cancelling, someone else booking first, held slots, admin confirm and walk-in, admin cancel with reason, phone smoke tests |
| CI | GitHub Actions | gofmt, vet, all Go tests with `-race`, type check and build, Playwright, Newman |

See the [test plan](docs/TEST_PLAN.md) for scope, cases and the bugs the tests caught during development.

## Architecture

```
frontend/  React + TypeScript (Vite)  ──HTTP/JSON──▶  backend/  Go REST API  ──▶  PostgreSQL
           TanStack Query, React Router               chi router, pgx, JWT           btree_gist
```

```
backend/
  cmd/api/            entry point: config, migrations, seed, hold-expiry job, HTTP server
  internal/domain/    venue rules: hours, prices, limits, cancel policy (no DB or HTTP code)
  internal/store/     all SQL: users, courts, bookings, availability, reports
  internal/api/       HTTP handlers, auth and role middleware, JSON errors
  internal/auth/      JWT and bcrypt
  internal/db/        connection + embedded SQL migrations
  internal/seed/      demo venue: 7 courts, 7 users, ~3,000 bookings over three months
frontend/
  src/pages/          Jadwal (schedule), Booking, Booking saya, Dashboard, Lapangan, sign in / sign up
  src/components/     UI kit, layout, booking status and actions, revenue chart, occupancy heatmap
  src/lib/            typed API client, auth context, Rupiah/date formatting in Asia/Jakarta
  e2e/                Playwright tests
docs/                 Postman collection, test plan, screenshots
```

Times are stored as `timestamptz` and every venue rule (opening hours, "today", peak hours, report days) is computed in the venue's timezone (`VENUE_TIMEZONE`, default `Asia/Jakarta`), so a browser in another timezone still sees the venue's hours. Money is whole Rupiah in `BIGINT` columns.

What other customers see is limited on purpose: the schedule shows a slot as taken or held, never who booked it. Customers see their own bookings marked as theirs; only the admin sees names and phone numbers.

## Run it locally

Requirements: Docker Desktop and Node.js 20+. Go is optional (the API runs in Docker).

```bash
# 1. Database + API (creates the demo venue on first start)
docker compose up --build -d

# 2. Frontend
cd frontend
npm install
npm run dev
```

Open http://localhost:5175 and click **Masuk sebagai Pelanggan** or **Masuk sebagai Admin**.

### Run the tests

```bash
# Go unit + integration tests (uses the sewalapang_test database from docker compose)
cd backend
TEST_DATABASE_URL="postgres://sewalapang:sewalapang@localhost:5435/sewalapang_test?sslmode=disable" go test -race ./...

# Playwright (needs the API running)
cd frontend
npx playwright install chromium   # or set PW_CHANNEL=msedge to use the installed Edge
npm run test:e2e

# Postman collection from the command line
npx newman run docs/SewaLapang.postman_collection.json
```

No Go installed? Run the backend checks inside Docker:

```bash
docker run --rm -v "$PWD/backend:/src" -w /src golang:1.25 sh scripts/docker-go.sh check
```

## API

All endpoints are under `/api` and return JSON. Errors always look like
`{"error": {"code": "validation_failed", "message": "...", "fields": {"start_hour": "..."}}}`.

| Method | Path | Who | Description |
|---|---|---|---|
| GET | `/health` | public | API and database status |
| POST | `/auth/register` | public | Create a customer account (never an admin) |
| POST | `/auth/login` | public | JWT token and user |
| GET | `/auth/me` | signed in | Current user |
| GET | `/venue` | public | Name, opening hours, peak hours, hold time, cancel policy |
| GET | `/courts?all=1`, `/courts/{id}` | public | Active courts; `all=1` adds inactive ones for the admin |
| GET | `/availability?date=` | public | Every court's hours: free, held, booked, past, or mine; booking details for the admin only |
| POST | `/bookings` | signed in | Book; the admin can add `customer_name` for a walk-in (saved as paid) |
| GET | `/bookings?status=&court_id=&from=&to=&when=&q=&page=`, `/bookings/{id}` | signed in | Customers only see their own |
| POST | `/bookings/{id}/cancel` | signed in | Customer: 24h before the start. Admin: any time before it ends, with a reason |
| POST | `/bookings/{id}/confirm` | admin | Mark as paid |
| POST / PUT | `/courts`, `/courts/{id}` | admin | Create, update |
| GET | `/reports/summary?from=&to=` | admin | Revenue, occupancy, daily series, heatmap, per court |

## Deploy (free tiers)

1. **Database**: create a PostgreSQL database on [Neon](https://neon.tech) or Supabase and copy the connection string. The first migration runs `CREATE EXTENSION btree_gist`; both providers allow it. If yours does not, enable the extension in its dashboard first.
2. **API**: on [Render](https://render.com), create a *Web Service* from this repo with root directory `backend` and the Docker runtime. Set the variables from [`backend/.env.example`](backend/.env.example) (`APP_ENV=production`, `DATABASE_URL`, a random `JWT_SECRET` of 32+ characters, `CORS_ORIGINS` = your Vercel URL, `VENUE_TIMEZONE`). For a public demo also set `SEED_DEMO=true` and `DEMO_RESET_DAILY=true`: the database is **erased** and seeded again on the first start of each day, so visitors always find clean data.
3. **Frontend**: on [Vercel](https://vercel.com), import the repo with root directory `frontend` and set `VITE_API_URL` to the Render URL.
4. Put the Vercel URL at the top of this README and on your portfolio.
5. Optional: set the GitHub Actions variable `DEMO_API_URL` to the Render URL. [`demo-warmup.yml`](.github/workflows/demo-warmup.yml) then wakes the API once after midnight (WIB), so the daily reset is done before anyone visits.

Free Render services sleep after 15 quiet minutes. The first visit then takes about a minute, and the frontend says so while it waits.

## What I learned / decisions

- An exclusion constraint turns "no double booking" from code that has to be right everywhere into a rule the database guarantees. The concurrency test proves it.
- A booking is a time range, not a set of hour rows: one row per booking, merged cells in the schedule, and the same range type in the constraint and the reports.
- Unpaid holds need both a time limit and a per-customer limit; otherwise one person can block a whole evening.
- Keeping the selection in the URL means a guest who has to sign in comes back to exactly the slot they picked.
- The concurrency test earned its place: it failed once in about thirty runs, and the database log showed `deadlock detected` between overlapping inserts. Never double-booked, but the loser got a 500 instead of "slot taken". A per-court lock fixed the cause; a retry on deadlock stays as a safety net.
- Testing also caught: signing out from a protected page sent the user to the sign-in page, form errors sometimes did not get keyboard focus, the schedule grid overflowed on a 1366px laptop, and short demo data made the dashboard comparisons meaningless.
