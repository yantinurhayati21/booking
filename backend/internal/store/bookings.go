package store

import (
	"context"
	"crypto/rand"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/yantinurhayati21/booking/backend/internal/domain"
)

type CourtRef struct {
	ID    int64  `json:"id"`
	Name  string `json:"name"`
	Sport string `json:"sport"`
}

type Booking struct {
	ID            int64      `json:"id"`
	Code          string     `json:"code"`
	Court         CourtRef   `json:"court"`
	UserID        *int64     `json:"user_id"`
	CustomerName  string     `json:"customer_name"`
	CustomerPhone string     `json:"customer_phone"`
	WalkIn        bool       `json:"walk_in"`
	StartsAt      time.Time  `json:"starts_at"`
	EndsAt        time.Time  `json:"ends_at"`
	Hours         int        `json:"hours"`
	Total         int64      `json:"total"`
	Status        string     `json:"status"`
	HoldExpiresAt *time.Time `json:"hold_expires_at"`
	PaidAt        *time.Time `json:"paid_at"`
	CancelReason  *string    `json:"cancel_reason"`
	CancelledAt   *time.Time `json:"cancelled_at"`
	CancelledBy   *string    `json:"cancelled_by"` // "customer" or "admin"
	Note          string     `json:"note"`
	CreatedAt     time.Time  `json:"created_at"`
}

const bookingSelect = `
SELECT b.id, b.code, c.id, c.name, c.sport, b.user_id, b.customer_name, b.customer_phone,
       b.starts_at, b.ends_at, b.hours, b.total, b.status, b.hold_expires_at, b.paid_at,
       b.cancel_reason, b.cancelled_at, cu.role, b.note, b.created_at
FROM bookings b
JOIN courts c ON c.id = b.court_id
LEFT JOIN users cu ON cu.id = b.cancelled_by`

func scanBooking(row pgx.Row) (Booking, error) {
	var b Booking
	var cancelRole *string
	err := row.Scan(&b.ID, &b.Code, &b.Court.ID, &b.Court.Name, &b.Court.Sport, &b.UserID, &b.CustomerName, &b.CustomerPhone,
		&b.StartsAt, &b.EndsAt, &b.Hours, &b.Total, &b.Status, &b.HoldExpiresAt, &b.PaidAt,
		&b.CancelReason, &b.CancelledAt, &cancelRole, &b.Note, &b.CreatedAt)
	if err != nil {
		return Booking{}, mapNoRows(err)
	}
	b.WalkIn = b.UserID == nil
	if cancelRole != nil {
		who := "customer"
		if *cancelRole == domain.RoleAdmin {
			who = "admin"
		}
		b.CancelledBy = &who
	}
	return b, nil
}

func scanBookings(rows pgx.Rows) ([]Booking, error) {
	defer rows.Close()
	out := []Booking{}
	for rows.Next() {
		b, err := scanBooking(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// expireSQL releases unpaid bookings whose hold has run out.
const expireSQL = `UPDATE bookings SET status = 'expired' WHERE status = 'pending' AND hold_expires_at <= now()`

// ExpireHolds runs periodically (and before reads) so the slots of unpaid
// bookings become free again.
func (s *Store) ExpireHolds(ctx context.Context) (int64, error) {
	tag, err := s.pool.Exec(ctx, expireSQL)
	return tag.RowsAffected(), err
}

// codeAlphabet has no 0/O or 1/I, so codes can be read out over the phone.
const codeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

// NewCode returns a booking code like SL-7KQ2MD.
func NewCode() string {
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	for i := range b {
		b[i] = codeAlphabet[int(b[i])%len(codeAlphabet)]
	}
	return "SL-" + string(b)
}

type NewBooking struct {
	CourtID       int64
	UserID        *int64 // nil for a walk-in recorded by staff
	CustomerName  string
	CustomerPhone string
	Start, End    time.Time
	Hours         int
	Total         int64
	Status        string     // pending (customer) or confirmed (staff, paid at the desk)
	HoldUntil     *time.Time // for pending
	Note          string
	CreatedBy     int64
	MaxPending    int // customers may hold at most this many unpaid bookings (0 = no limit)
}

// ErrTooManyPending is returned when a customer already holds MaxPending unpaid bookings.
type ErrTooManyPending struct{ Max int }

func (e ErrTooManyPending) Error() string {
	return fmt.Sprintf("Kamu masih punya %d booking yang belum dibayar. Selesaikan atau batalkan dulu sebelum booking lagi.", e.Max)
}

// retryable reports errors where running the transaction again is the fix:
// deadlock_detected and serialization_failure. CreateBooking takes a per-court
// lock so these should not happen; the retry is a safety net. On a retry the
// transaction sees the committed winner and gets a normal exclusion_violation.
func retryable(err error) bool {
	pg := pgErr(err)
	return pg != nil && (pg.Code == "40P01" || pg.Code == "40001")
}

// CreateBooking inserts a booking. Overlaps are refused by the database's
// exclusion constraint, which turns into domain.ErrSlotTaken here. This
// holds even when two people book the same slot at the same moment.
func (s *Store) CreateBooking(ctx context.Context, nb NewBooking) (Booking, error) {
	var lastErr error
	for attempt := 0; attempt < 3; attempt++ {
		tx, err := s.pool.Begin(ctx)
		if err != nil {
			return Booking{}, err
		}
		// A hold that just ran out must not block this booking.
		if _, err := tx.Exec(ctx, expireSQL+` AND court_id = $1`, nb.CourtID); err != nil {
			_ = tx.Rollback(ctx)
			if retryable(err) {
				lastErr = err
				continue
			}
			return Booking{}, err
		}
		if nb.MaxPending > 0 && nb.UserID != nil {
			// Serialise this customer's bookings so two quick requests cannot
			// both pass the count below.
			var n int
			_, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(1, $1::int)`, *nb.UserID)
			if err == nil {
				err = tx.QueryRow(ctx, `SELECT count(*) FROM bookings WHERE user_id = $1 AND status = 'pending' AND hold_expires_at > now()`,
					*nb.UserID).Scan(&n)
			}
			if err != nil {
				_ = tx.Rollback(ctx)
				return Booking{}, err
			}
			if n >= nb.MaxPending {
				_ = tx.Rollback(ctx)
				return Booking{}, ErrTooManyPending{nb.MaxPending}
			}
		}
		// Queue bookings for the same court. The exclusion constraint alone
		// already prevents overlaps, but simultaneous overlapping inserts can
		// deadlock while checking it (each waits for the other); the database
		// then aborts one after deadlock_timeout (1s). Locks are always taken
		// customer first, court second, so they cannot form a cycle.
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(2, $1::int)`, nb.CourtID); err != nil {
			_ = tx.Rollback(ctx)
			return Booking{}, err
		}
		var paidAt *time.Time
		if nb.Status == domain.StatusConfirmed {
			now := time.Now()
			paidAt = &now
		}
		var id int64
		err = tx.QueryRow(ctx, `
			INSERT INTO bookings (code, court_id, user_id, customer_name, customer_phone, starts_at, ends_at, hours, total,
			                      status, hold_expires_at, paid_at, confirmed_by, note, created_by)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, CASE WHEN $12::timestamptz IS NULL THEN NULL ELSE $13::bigint END, $14, $13)
			RETURNING id`,
			NewCode(), nb.CourtID, nb.UserID, nb.CustomerName, nb.CustomerPhone, nb.Start, nb.End, nb.Hours, nb.Total,
			nb.Status, nb.HoldUntil, paidAt, nb.CreatedBy, nb.Note).Scan(&id)
		if pg := pgErr(err); pg != nil {
			_ = tx.Rollback(ctx)
			switch {
			case pg.Code == "23P01": // exclusion_violation
				return Booking{}, domain.ErrSlotTaken
			case pg.Code == "23505" && strings.Contains(pg.ConstraintName, "code"):
				lastErr = fmt.Errorf("could not generate a unique booking code")
				continue // random code collided; try another
			case retryable(err):
				lastErr = err
				continue
			case pg.Code == "23503":
				return Booking{}, domain.FieldErrors{"court_id": "Lapangan tidak ditemukan"}
			}
			return Booking{}, err
		}
		if err != nil {
			_ = tx.Rollback(ctx)
			return Booking{}, err
		}
		if err := tx.Commit(ctx); err != nil {
			if retryable(err) {
				lastErr = err
				continue
			}
			return Booking{}, err
		}
		return s.GetBooking(ctx, id)
	}
	return Booking{}, lastErr
}

func (s *Store) GetBooking(ctx context.Context, id int64) (Booking, error) {
	return scanBooking(s.pool.QueryRow(ctx, bookingSelect+` WHERE b.id = $1`, id))
}

// ActiveBetween returns the bookings that hold a court between two times:
// confirmed, or pending with a hold that has not run out.
func (s *Store) ActiveBetween(ctx context.Context, from, to time.Time) ([]Booking, error) {
	rows, err := s.pool.Query(ctx, bookingSelect+`
		WHERE b.starts_at < $2 AND b.ends_at > $1
		  AND (b.status = 'confirmed' OR (b.status = 'pending' AND b.hold_expires_at > now()))
		ORDER BY b.starts_at`, from, to)
	if err != nil {
		return nil, err
	}
	return scanBookings(rows)
}

type BookingFilter struct {
	UserID   *int64
	CourtID  *int64
	Status   string // a status, or "active" (pending + confirmed)
	From, To string // YYYY-MM-DD, venue time, inclusive, on the booking's start
	When     string // "upcoming" (not ended yet) or "past"
	Query    string // code or customer name/phone
	Page     int
	PageSize int
}

type BookingList struct {
	Items    []Booking `json:"items"`
	Total    int       `json:"total"`
	Page     int       `json:"page"`
	PageSize int       `json:"page_size"`
}

func (s *Store) ListBookings(ctx context.Context, f BookingFilter) (BookingList, error) {
	if _, err := s.ExpireHolds(ctx); err != nil {
		return BookingList{}, err
	}
	args := []any{s.tz}
	arg := func(v any) string {
		args = append(args, v)
		return fmt.Sprintf("$%d", len(args))
	}
	where := []string{"$1::text IS NOT NULL"}
	if f.UserID != nil {
		where = append(where, "b.user_id = "+arg(*f.UserID))
	}
	if f.CourtID != nil {
		where = append(where, "b.court_id = "+arg(*f.CourtID))
	}
	switch f.Status {
	case "":
	case "active":
		where = append(where, "b.status IN ('pending', 'confirmed')")
	default:
		where = append(where, "b.status = "+arg(f.Status))
	}
	if f.From != "" {
		where = append(where, "(b.starts_at AT TIME ZONE $1)::date >= "+arg(f.From)+"::date")
	}
	if f.To != "" {
		where = append(where, "(b.starts_at AT TIME ZONE $1)::date <= "+arg(f.To)+"::date")
	}
	order := "b.starts_at DESC, b.id DESC"
	switch f.When {
	case "upcoming":
		where = append(where, "b.ends_at > now()")
		order = "b.starts_at, b.id"
	case "past":
		where = append(where, "b.ends_at <= now()")
	}
	if q := strings.TrimSpace(f.Query); q != "" {
		p := arg("%" + strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(q) + "%")
		where = append(where, "(b.code ILIKE "+p+" OR b.customer_name ILIKE "+p+" OR b.customer_phone ILIKE "+p+")")
	}
	whereSQL := " WHERE " + strings.Join(where, " AND ")

	out := BookingList{Items: []Booking{}, Page: f.Page, PageSize: f.PageSize}
	if err := s.pool.QueryRow(ctx, `SELECT count(*) FROM bookings b`+whereSQL, args...).Scan(&out.Total); err != nil {
		return out, err
	}
	rows, err := s.pool.Query(ctx, bookingSelect+whereSQL+" ORDER BY "+order+" LIMIT "+arg(f.PageSize)+" OFFSET "+arg((f.Page-1)*f.PageSize), args...)
	if err != nil {
		return out, err
	}
	out.Items, err = scanBookings(rows)
	return out, err
}

// lockBooking reads a booking for update inside tx, releasing it first if
// its hold has expired.
func lockBooking(ctx context.Context, tx pgx.Tx, id int64) (status string, start, end time.Time, err error) {
	if _, err = tx.Exec(ctx, expireSQL+` AND id = $1`, id); err != nil {
		return
	}
	err = tx.QueryRow(ctx, `SELECT status, starts_at, ends_at FROM bookings WHERE id = $1 FOR UPDATE`, id).Scan(&status, &start, &end)
	err = mapNoRows(err)
	return
}

// Confirm marks a pending booking as paid.
func (s *Store) Confirm(ctx context.Context, id, adminID int64) (Booking, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Booking{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	status, _, end, err := lockBooking(ctx, tx, id)
	if err != nil {
		return Booking{}, err
	}
	switch {
	case status == domain.StatusExpired:
		return Booking{}, domain.FieldErrors{"status": "Batas waktu pembayaran sudah lewat, slot sudah dilepas"}
	case status != domain.StatusPending:
		return Booking{}, domain.FieldErrors{"status": "Hanya booking yang menunggu pembayaran yang bisa dikonfirmasi"}
	case !end.After(time.Now()):
		return Booking{}, domain.FieldErrors{"status": "Booking sudah selesai"}
	}
	if _, err := tx.Exec(ctx, `UPDATE bookings SET status = 'confirmed', paid_at = now(), confirmed_by = $2, hold_expires_at = NULL WHERE id = $1`, id, adminID); err != nil {
		return Booking{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Booking{}, err
	}
	return s.GetBooking(ctx, id)
}

// Cancel cancels a booking if check (the venue's cancel rules) allows it.
func (s *Store) Cancel(ctx context.Context, id, byUser int64, reason string, check func(status string, start, end time.Time) error) (Booking, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Booking{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	status, start, end, err := lockBooking(ctx, tx, id)
	if err != nil {
		return Booking{}, err
	}
	if err := check(status, start, end); err != nil {
		return Booking{}, err
	}
	if _, err := tx.Exec(ctx, `
		UPDATE bookings SET status = 'cancelled', cancel_reason = $2, cancelled_by = $3, cancelled_at = now(), hold_expires_at = NULL
		WHERE id = $1`, id, reason, byUser); err != nil {
		return Booking{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Booking{}, err
	}
	return s.GetBooking(ctx, id)
}
