# SewaLapang test plan

## 1. Scope

| In scope | Out of scope |
|---|---|
| Sign up, sign in, roles (customer / admin) | Online payment (payment happens at the desk; the admin marks it paid) |
| Schedule: availability, prices, peak hours, selection, privacy of other bookings | Email / WhatsApp notifications (not built) |
| Booking correctness: no overlaps, server prices, limits, concurrency | Load / performance testing beyond the concurrency test |
| Holds: 60-minute expiry, release of the slot | Multiple venues, recurring bookings (not built) |
| Cancelling (customer 24h rule, admin with reason), confirming payment, walk-ins | Cross-browser beyond Chromium/Edge |
| Courts, booking list and filters, reports | |
| API validation, error format, permissions, CORS | |
| Responsive layout (desktop 1366px+, phone 375–390px) | |

**Main risks**, which get the most tests: two bookings for the same court and hour, a wrong price (especially peak hours), a customer seeing other customers' names or phone numbers, holds that never expire, and reports counting the wrong day because of timezones.

## 2. Approach

| Level | Tool | Location | Runs in CI |
|---|---|---|---|
| Unit | Go `testing` | `backend/internal/**/*_test.go` | Yes |
| API integration (real PostgreSQL) | Go `httptest` | `backend/internal/api/api_test.go` | Yes |
| API contract / negative | Postman + Newman | `docs/SewaLapang.postman_collection.json` | Yes |
| End-to-end UI | Playwright (TypeScript) | `frontend/e2e/` | Yes |
| Exploratory | Manual, desktop + phone | — | — |

E2E and Postman runs create their own court and customer, so they do not depend on the demo bookings and can be repeated without resetting the database. Holds and the 24-hour rule are tested without waiting: the tests move a hold's expiry into the past in the database, or insert a booking that starts in three hours.

**Entry criteria:** API and database start cleanly (`btree_gist` available), demo data is seeded.
**Exit criteria:** all automated tests pass, no open Critical/High defects.

## 3. Test cases

### Sign up, sign in and roles
| ID | Case | Expected | Automated |
|---|---|---|---|
| AUTH-01 | Wrong password | "Email atau kata sandi salah", stays on sign in | E2E, API, Postman |
| AUTH-02 | Admin signs in | Dashboard | E2E (desktop + phone), Postman |
| AUTH-03 | Sign up with an empty form | One message per field, focus on the first | E2E |
| AUTH-04 | Sign up with `+62 812…` | Account created, phone saved as `0812…`, role customer | E2E, API, Postman |
| AUTH-05 | Sign up with an existing email in another case | "Email ini sudah terdaftar" on the email field | E2E, API, Postman |
| AUTH-06 | Sign up with `"role": "admin"` | 400; public sign-up always creates a customer | API, Postman |
| AUTH-07 | Customer opens `/admin`, `/admin/booking`, `/admin/lapangan` | Redirected to the schedule | E2E |
| AUTH-08 | Customer calls admin endpoints (confirm, courts, reports) | 403 | API, Postman |
| AUTH-09 | No token on a protected endpoint | 401 | API, Postman |
| AUTH-10 | Invalid token on a public endpoint | Treated as a guest, not 401 | API |
| AUTH-11 | Sign out from a protected page | Back on the schedule; a later visit to a protected page asks to sign in | E2E |

### Schedule and selection
| ID | Case | Expected | Automated |
|---|---|---|---|
| SCH-01 | Guest views the schedule | Taken hours show as taken / held, no names | API, Postman |
| SCH-02 | Customer views a day with their booking | Their hours are "Booking kamu" | E2E, API |
| SCH-03 | Admin views the schedule | Names in the cells, one cell per booking | E2E, API |
| SCH-04 | Guest picks 2 hours, then signs in | Back on the same date, court and hours | E2E |
| SCH-05 | Held slot | Disabled; selection cannot extend into it, + extends the other way | E2E |
| SCH-06 | Price of 16.00–18.00 on a weekday | One normal + one peak hour | E2E, Unit, Postman |
| SCH-07 | Weekend | All hours at peak price | Unit (E2E and Postman check it when their date falls on a weekend) |
| SCH-08 | Hours already past today | Not bookable; the admin may still record the hour in progress | Unit |
| SCH-09 | 16 hours on a 1366px screen | Grid fits without horizontal scrolling | Manual |
| SCH-10 | Phone | List per court, same statuses | E2E (phone smoke), Manual |

### Booking
| ID | Case | Expected | Automated |
|---|---|---|---|
| BK-01 | Customer books 2 hours | Pending, code `SL-XXXXXX`, hold countdown, total from the server | E2E, API, Postman |
| BK-02 | Request includes a price | 400 | API, Postman |
| BK-03 | Start before opening, 5 hours, more than 30 days ahead, in the past | 422 on the field | Unit, API, Postman |
| BK-04 | Overlapping booking (customer or admin) | 409 `slot_taken` | API, Postman |
| BK-05 | Adjacent booking (ends 18.00 / starts 18.00) | Allowed | API, Postman |
| BK-06 | **20 customers, 3 rounds of overlapping requests at the same time** | No two active bookings overlap | API |
| BK-07 | Someone else books while the dialog is open | Message "baru saja dipesan orang lain", selection cleared, schedule refreshed | E2E |
| BK-08 | Fourth unpaid booking | 409 `too_many_pending`; admin walk-ins are not limited | API |
| BK-09 | Hold passes 60 minutes | Status expired, slot free again, confirming it fails with a clear message | API |
| BK-10 | Booking starts in less than 60 minutes | Hold ends at the start time | Manual |
| BK-11 | Admin walk-in without a name | "Isi nama pemesan" | E2E, API |
| BK-12 | Admin walk-in | Confirmed and paid immediately | E2E, API, Postman |
| BK-13 | Customer sets `customer_name` | Ignored / refused; only the admin books for others | API |

### Confirm and cancel
| ID | Case | Expected | Automated |
|---|---|---|---|
| CNL-01 | Admin confirms payment | Confirmed, paid time and admin recorded | E2E, API, Postman |
| CNL-02 | Confirm twice | 422 | API, Postman |
| CNL-03 | Customer cancels a pending booking | Cancelled by customer, slot free | E2E, API |
| CNL-04 | Customer cancels a paid booking ≥ 24h ahead | Allowed | API, Postman |
| CNL-05 | Customer cancels a paid booking < 24h ahead | 422 "24 jam"; the page explains why instead of showing the button | Unit, API (page: Manual) |
| CNL-06 | Admin cancels without a reason | "Tulis alasan pembatalan…" / 422 | E2E, API |
| CNL-07 | Admin cancels with a reason | Customer sees "oleh admin: <reason>" | E2E, API |
| CNL-08 | Cancel another customer's booking | 404 | API |

### Courts and reports
| ID | Case | Expected | Automated |
|---|---|---|---|
| CRT-01 | Peak price below normal price, unknown sport | 422 on the fields | Unit, API, Postman |
| CRT-02 | Duplicate court name (any case) | 422 on name | API |
| CRT-03 | Deactivated court | Hidden from guests, not bookable; the admin still sees it with `all=1` | API |
| RPT-01 | Summary after a walk-in, a paid and a cancelled booking | Only paid bookings in revenue and occupancy (3 of 32 open hours) | API |
| RPT-02 | Days without bookings | Still in the daily series with 0 | API, Postman |
| RPT-03 | `from` after `to` | 400 | API, Postman |
| RPT-04 | Heatmap | 7 days × 16 open hours | API, Postman |
| RPT-05 | Chart and heatmap have table views | Visible tables, values on hover / focus | Manual |

## 4. Defects found during development

| ID | Severity | Found by | Description | Status |
|---|---|---|---|---|
| D-01 | Medium | Manual, then Playwright (AUTH-11) | Signing out from a protected page (e.g. My bookings) landed on the sign-in page instead of the schedule, because the page guard redirected before the sign-out navigation. A first fix that navigated before signing out was not reliable; the auth context now tells a deliberate sign-out apart from an expired session. | Fixed |
| D-02 | Low | Playwright (AUTH-03), intermittent | After a rejected form, focus sometimes did not move to the first invalid field: it was set in `requestAnimationFrame`, which could run before React rendered the error state. Moved into an effect that runs after the render; the same fix was applied to the court form. | Fixed, 27/27 in repeated runs |
| D-03 | Medium | Manual, 1366px | The schedule grid was wider than a 1366px laptop screen, hiding the evening (peak) hours behind a horizontal scroll. Later, long walk-in names made some hour columns wider than others. Columns are now fixed-width. | Fixed |
| D-04 | Low | Dashboard review | The demo data only covered 35 days, so "vs previous 30 days" compared against an almost empty period (+345%). The seed now covers 75 days back. | Fixed |
| D-05 | Low | Integration tests (setup) | Test users were created with arguments in the wrong order (password hash saved as the phone), so every test got 401. A test bug, not an app bug, but it showed the store function needed clearer parameters. | Fixed |
| D-06 | High | Go integration test (BK-06) under `-race`, intermittent | Two overlapping bookings inserted at the same instant could deadlock while PostgreSQL checked the exclusion constraint (each waited for the other). The database aborted one after `deadlock_timeout` (1s) and the API answered 500 instead of 409. No double booking ever happened, but customers saw an error and waited. Found as 1 failure in about 30 runs; the database log showed 11 `deadlock detected` entries. Fixed by queuing inserts per court with `pg_advisory_xact_lock` (customer lock first, court lock second, so no cycle), plus a retry on `40P01`/`40001` as a safety net. | Fixed: concurrency test 8× in a row plus the full suite under `-race`, 0 deadlocks in the database log |
| D-07 | Medium | Playwright (BK-01), intermittent | After a successful booking the customer sometimes stayed on the schedule with "Jam yang kamu pilih sudah tidak tersedia" instead of opening the booking page. The dialog closed and the schedule refreshed before the navigation finished; the refreshed hours were now the customer's own, the selection check cleared the selection, and that URL change cancelled the navigation. The dialog now stays open until the page changes. | Fixed |
