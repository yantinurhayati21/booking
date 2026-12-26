// Package store contains every SQL query. Handlers never write SQL.
package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yantinurhayati21/booking/backend/internal/domain"
)

var (
	ErrNotFound = errors.New("not found")
	ErrConflict = errors.New("already exists")
)

type Store struct {
	pool *pgxpool.Pool
	tz   string // venue timezone, e.g. Asia/Jakarta
}

func New(pool *pgxpool.Pool, timezone string) *Store { return &Store{pool: pool, tz: timezone} }

func (s *Store) Pool() *pgxpool.Pool { return s.pool }

func pgErr(err error) *pgconn.PgError {
	var pg *pgconn.PgError
	if errors.As(err, &pg) {
		return pg
	}
	return nil
}

func mapNoRows(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

// ---------- users ----------

type User struct {
	ID           int64     `json:"id"`
	Name         string    `json:"name"`
	Email        string    `json:"email"`
	Phone        string    `json:"phone"`
	Role         string    `json:"role"`
	PasswordHash string    `json:"-"`
	CreatedAt    time.Time `json:"created_at"`
}

const userCols = `id, name, email, phone, role, password_hash, created_at`

func scanUser(row pgx.Row) (User, error) {
	var u User
	err := row.Scan(&u.ID, &u.Name, &u.Email, &u.Phone, &u.Role, &u.PasswordHash, &u.CreatedAt)
	return u, mapNoRows(err)
}

func (s *Store) CreateUser(ctx context.Context, name, email, phone, hash, role string) (User, error) {
	u, err := scanUser(s.pool.QueryRow(ctx,
		`INSERT INTO users (name, email, phone, password_hash, role) VALUES ($1, lower($2), $3, $4, $5) RETURNING `+userCols,
		name, email, phone, hash, role))
	if pg := pgErr(err); pg != nil && pg.Code == "23505" {
		return User{}, ErrConflict
	}
	return u, err
}

func (s *Store) UserByEmail(ctx context.Context, email string) (User, error) {
	return scanUser(s.pool.QueryRow(ctx, `SELECT `+userCols+` FROM users WHERE email = lower($1)`, email))
}

func (s *Store) UserByID(ctx context.Context, id int64) (User, error) {
	return scanUser(s.pool.QueryRow(ctx, `SELECT `+userCols+` FROM users WHERE id = $1`, id))
}

// ---------- courts ----------

type Court struct {
	ID          int64     `json:"id"`
	Name        string    `json:"name"`
	Sport       string    `json:"sport"`
	Description string    `json:"description"`
	PriceHour   int64     `json:"price_hour"`
	PeakPrice   int64     `json:"peak_price_hour"`
	Active      bool      `json:"active"`
	SortOrder   int       `json:"sort_order"`
	CreatedAt   time.Time `json:"created_at"`
}

func (c Court) Prices() domain.Prices { return domain.Prices{Normal: c.PriceHour, Peak: c.PeakPrice} }

const courtCols = `id, name, sport, description, price_hour, peak_price_hour, active, sort_order, created_at`

func scanCourt(row pgx.Row) (Court, error) {
	var c Court
	err := row.Scan(&c.ID, &c.Name, &c.Sport, &c.Description, &c.PriceHour, &c.PeakPrice, &c.Active, &c.SortOrder, &c.CreatedAt)
	return c, mapNoRows(err)
}

func (s *Store) ListCourts(ctx context.Context, activeOnly bool) ([]Court, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+courtCols+` FROM courts WHERE active OR NOT $1 ORDER BY sort_order, name`, activeOnly)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Court{}
	for rows.Next() {
		c, err := scanCourt(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Store) GetCourt(ctx context.Context, id int64) (Court, error) {
	return scanCourt(s.pool.QueryRow(ctx, `SELECT `+courtCols+` FROM courts WHERE id = $1`, id))
}

func courtWriteErr(err error) error {
	if pg := pgErr(err); pg != nil && pg.Code == "23505" {
		return domain.FieldErrors{"name": "Nama lapangan sudah dipakai"}
	}
	return mapNoRows(err)
}

func (s *Store) CreateCourt(ctx context.Context, in domain.CourtInput) (Court, error) {
	c, err := scanCourt(s.pool.QueryRow(ctx, `
		INSERT INTO courts (name, sport, description, price_hour, peak_price_hour, active, sort_order)
		VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING `+courtCols,
		in.Name, in.Sport, in.Description, in.PriceHour, in.PeakPrice, *in.Active, in.SortOrder))
	return c, courtWriteErr(err)
}

// UpdateCourt changes a court. New prices apply to new bookings only: each
// booking keeps the total it was made with.
func (s *Store) UpdateCourt(ctx context.Context, id int64, in domain.CourtInput) (Court, error) {
	c, err := scanCourt(s.pool.QueryRow(ctx, `
		UPDATE courts SET name = $2, sport = $3, description = $4, price_hour = $5, peak_price_hour = $6, active = $7, sort_order = $8
		WHERE id = $1 RETURNING `+courtCols,
		id, in.Name, in.Sport, in.Description, in.PriceHour, in.PeakPrice, *in.Active, in.SortOrder))
	return c, courtWriteErr(err)
}
