// Package seed creates a demo venue: courts, an admin, customers, and about
// three months of bookings (eleven weeks back, two ahead), so the schedule and
// the reports, including the comparison with the previous period, have
// something to show on first start.
package seed

import (
	"context"
	"math/rand/v2"
	"time"

	"github.com/yantinurhayati21/booking/backend/internal/auth"
	"github.com/yantinurhayati21/booking/backend/internal/domain"
	"github.com/yantinurhayati21/booking/backend/internal/store"
)

const (
	AdminEmail    = "admin@sewalapang.test"
	CustomerEmail = "rina@sewalapang.test"
	Password      = "demo12345"
)

type person struct{ name, email, phone string }

var customers = []person{
	{"Rina Wulandari", CustomerEmail, "081234567801"},
	{"Budi Santoso", "budi@sewalapang.test", "081234567802"},
	{"Fajar Nugroho", "fajar@sewalapang.test", "081234567803"},
	{"Maya Putri", "maya@sewalapang.test", "081234567804"},
	{"Ahmad Hidayat", "ahmad@sewalapang.test", "081234567805"},
	{"Lestari Ningsih", "lestari@sewalapang.test", "081234567806"},
}

// Walk-in and phone bookings recorded by the admin.
var walkIns = []person{
	{"Komunitas Futsal Kemang", "", "081298760001"},
	{"Pak Joko", "", "081298760002"},
	{"PB Garuda Muda", "", "081298760003"},
	{"Tim Basket SMA 8", "", "081298760004"},
	{"Ibu Sri (arisan)", "", ""},
	{"Karang Taruna RW 05", "", "081298760006"},
	{"Dimas", "", "081298760007"},
}

var courts = []domain.CourtInput{
	{Name: "Futsal A", Sport: "futsal", Description: "Lantai vinyl, standar turnamen, 25 x 15 m", PriceHour: 150_000, PeakPrice: 200_000, SortOrder: 1},
	{Name: "Futsal B", Sport: "futsal", Description: "Rumput sintetis, 24 x 14 m", PriceHour: 130_000, PeakPrice: 180_000, SortOrder: 2},
	{Name: "Badminton 1", Sport: "badminton", Description: "Karpet BWF, pencahayaan LED", PriceHour: 50_000, PeakPrice: 70_000, SortOrder: 3},
	{Name: "Badminton 2", Sport: "badminton", Description: "Karpet BWF, pencahayaan LED", PriceHour: 50_000, PeakPrice: 70_000, SortOrder: 4},
	{Name: "Badminton 3", Sport: "badminton", Description: "Lantai kayu", PriceHour: 45_000, PeakPrice: 60_000, SortOrder: 5},
	{Name: "Basket", Sport: "basket", Description: "Full court, ring standar FIBA", PriceHour: 120_000, PeakPrice: 160_000, SortOrder: 6},
	{Name: "Ruang Serbaguna", Sport: "ruang", Description: "Kapasitas 40 orang, AC, proyektor, cocok untuk rapat atau senam", PriceHour: 100_000, PeakPrice: 100_000, SortOrder: 7},
}

// demand is the chance (0-1) that a court is booked at a given hour.
func demand(sport string, t time.Time) float64 {
	h := t.Hour()
	weekend := t.Weekday() == time.Saturday || t.Weekday() == time.Sunday
	var p float64
	switch {
	case h >= 18 && h <= 21:
		p = 0.75
	case h >= 16:
		p = 0.45
	case h >= 7 && h <= 9:
		p = 0.25
	default:
		p = 0.12
	}
	if weekend {
		p = max(p, 0.55)
		if h >= 8 && h <= 11 {
			p = 0.8
		}
	}
	switch sport {
	case "futsal":
		p *= 1.0
	case "badminton":
		p *= 0.9
	case "basket":
		p *= 0.6
	case "ruang":
		if weekend || h >= 18 {
			p = 0.08
		} else if h >= 9 && h <= 15 {
			p = 0.35 // meetings in office hours
		}
	}
	return min(p, 0.92)
}

// Run seeds the database once; it does nothing if any user exists.
func Run(ctx context.Context, st *store.Store, timezone string) (bool, error) {
	pool := st.Pool()
	var n int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM users`).Scan(&n); err != nil || n > 0 {
		return false, err
	}
	loc, err := time.LoadLocation(timezone)
	if err != nil {
		return false, err
	}
	venue := domain.DefaultVenue(loc)
	hash, err := auth.HashPassword(Password)
	if err != nil {
		return false, err
	}

	tx, err := pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	var adminID int64
	if err := tx.QueryRow(ctx, `INSERT INTO users (name, email, phone, password_hash, role, created_at)
		VALUES ('Hendra Wijaya', $1, '081200000001', $2, 'admin', now() - interval '120 days') RETURNING id`, AdminEmail, hash).Scan(&adminID); err != nil {
		return false, err
	}
	custIDs := make([]int64, len(customers))
	for i, c := range customers {
		if err := tx.QueryRow(ctx, `INSERT INTO users (name, email, phone, password_hash, role, created_at)
			VALUES ($1, $2, $3, $4, 'customer', now() - interval '100 days') RETURNING id`, c.name, c.email, c.phone, hash).Scan(&custIDs[i]); err != nil {
			return false, err
		}
	}
	type court struct {
		id    int64
		in    domain.CourtInput
		price domain.Prices
	}
	cs := make([]court, len(courts))
	for i, c := range courts {
		c.Normalize()
		cs[i] = court{in: c, price: domain.Prices{Normal: c.PriceHour, Peak: c.PeakPrice}}
		if err := tx.QueryRow(ctx, `INSERT INTO courts (name, sport, description, price_hour, peak_price_hour, sort_order, created_at)
			VALUES ($1, $2, $3, $4, $5, $6, now() - interval '90 days') RETURNING id`,
			c.Name, c.Sport, c.Description, c.PriceHour, c.PeakPrice, c.SortOrder).Scan(&cs[i].id); err != nil {
			return false, err
		}
	}

	rng := rand.New(rand.NewPCG(20261221, 7))
	now := time.Now()
	today := venue.Today(now)
	insert := func(c court, userIdx int, start time.Time, hours int, status string) error {
		end := start.Add(time.Duration(hours) * time.Hour)
		total, _ := venue.Quote(c.price, start, hours)
		created := start.Add(-time.Duration(1+rng.IntN(72)) * time.Hour)
		if created.After(now) {
			created = now.Add(-time.Duration(rng.IntN(120)+5) * time.Minute)
		}
		var userID *int64
		name, phone, createdBy := "", "", adminID
		if userIdx >= 0 {
			userID = &custIDs[userIdx]
			name, phone, createdBy = customers[userIdx].name, customers[userIdx].phone, custIDs[userIdx]
		} else {
			p := walkIns[rng.IntN(len(walkIns))]
			name, phone = p.name, p.phone
		}
		var hold, paid, cancelledAt *time.Time
		var confirmedBy, cancelledBy *int64
		var reason *string
		switch status {
		case domain.StatusPending:
			h := now.Add(time.Duration(20+rng.IntN(35)) * time.Minute)
			created = h.Add(-venue.Hold)
			hold = &h
		case domain.StatusConfirmed:
			p := created.Add(time.Duration(10+rng.IntN(50)) * time.Minute)
			if p.After(now) {
				p = now
			}
			paid, confirmedBy = &p, &adminID
		case domain.StatusExpired:
			h := created.Add(venue.Hold)
			hold = &h
		case domain.StatusCancelled:
			c := created.Add(time.Duration(2+rng.IntN(20)) * time.Hour)
			if c.After(now) {
				c = now
			}
			r := []string{"Hujan, tim tidak lengkap", "Jadwal bentrok dengan acara kantor", "Salah pilih jam"}[rng.IntN(3)]
			cancelledAt, reason = &c, &r
			cancelledBy = userID
			if cancelledBy == nil {
				cancelledBy = &adminID
			}
		}
		_, err := tx.Exec(ctx, `
			INSERT INTO bookings (code, court_id, user_id, customer_name, customer_phone, starts_at, ends_at, hours, total, status,
			                      hold_expires_at, paid_at, confirmed_by, cancel_reason, cancelled_by, cancelled_at, created_by, created_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
			store.NewCode(), c.id, userID, name, phone, start, end, hours, total, status,
			hold, paid, confirmedBy, reason, cancelledBy, cancelledAt, createdBy, created)
		return err
	}

	// Rina's own history, placed first so the demo account always has an
	// upcoming paid booking, one waiting for payment and past games.
	rina := map[[2]int]bool{} // court index, day offset*100+hour
	mark := func(ci, day, hour, hours int) {
		for h := hour; h < hour+hours; h++ {
			rina[[2]int{ci, day*100 + h}] = true
		}
	}
	at := func(day, hour int) time.Time {
		d := today.AddDate(0, 0, day)
		return time.Date(d.Year(), d.Month(), d.Day(), hour, 0, 0, 0, loc)
	}
	for _, b := range []struct {
		ci, day, hour, hours int
		status               string
	}{
		{2, 2, 19, 2, domain.StatusConfirmed},
		{0, 4, 20, 1, domain.StatusPending},
		{2, -5, 19, 2, domain.StatusConfirmed},
		{2, -12, 19, 2, domain.StatusConfirmed},
		{0, -9, 20, 1, domain.StatusCancelled},
		{2, -19, 19, 2, domain.StatusConfirmed},
		{3, -26, 18, 1, domain.StatusExpired},
	} {
		if err := insert(cs[b.ci], 0, at(b.day, b.hour), b.hours, b.status); err != nil {
			return false, err
		}
		if b.status == domain.StatusConfirmed || b.status == domain.StatusPending {
			mark(b.ci, b.day, b.hour, b.hours)
		}
	}

	for day := -75; day <= 14; day++ {
		for ci, c := range cs {
			for hour := venue.OpenHour; hour < venue.CloseHour; {
				start := at(day, hour)
				hours := 1
				if c.in.Sport == "futsal" || c.in.Sport == "badminton" {
					if rng.Float64() < 0.4 {
						hours = 2
					}
				} else if c.in.Sport == "ruang" && rng.Float64() < 0.5 {
					hours = 2 + rng.IntN(2)
				}
				hours = min(hours, venue.CloseHour-hour)
				busy := false
				for h := hour; h < hour+hours; h++ {
					busy = busy || rina[[2]int{ci, day*100 + h}]
				}
				// Further ahead, fewer slots are booked yet.
				p := demand(c.in.Sport, start)
				if day > 0 {
					p *= max(0.15, 1-float64(day)/12)
				}
				if busy || rng.Float64() >= p {
					hour++
					continue
				}
				status := domain.StatusConfirmed
				ended := !start.Add(time.Duration(hours) * time.Hour).After(now)
				switch r := rng.Float64(); {
				case r < 0.05:
					status = domain.StatusCancelled
				case r < 0.08 && ended:
					status = domain.StatusExpired
				case r < 0.16 && day >= 1 && day <= 6:
					status = domain.StatusPending
				}
				who := -1 // walk-in
				if rng.Float64() < 0.6 {
					who = 1 + rng.IntN(len(customers)-1) // anyone but Rina
				}
				if status == domain.StatusPending && who < 0 {
					status = domain.StatusConfirmed // walk-ins are paid at the desk
				}
				if err := insert(c, who, start, hours, status); err != nil {
					return false, err
				}
				hour += hours
			}
		}
	}
	return true, tx.Commit(ctx)
}
