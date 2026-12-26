package store

import (
	"context"
	"time"

	"github.com/yantinurhayati21/booking/backend/internal/domain"
)

type DayStat struct {
	Date     string `json:"date"`
	Revenue  int64  `json:"revenue"`
	Bookings int    `json:"bookings"`
	Hours    int    `json:"hours"`
}

type CourtStat struct {
	CourtRef
	Bookings  int     `json:"bookings"`
	Hours     int     `json:"hours"`
	Revenue   int64   `json:"revenue"`
	Occupancy float64 `json:"occupancy"` // booked hours / open hours, 0-1
}

// HeatCell is the share of court-hours booked for one weekday and hour.
type HeatCell struct {
	Weekday   int     `json:"weekday"` // 1 = Monday … 7 = Sunday
	Hour      int     `json:"hour"`
	Hours     int     `json:"hours"`
	Occupancy float64 `json:"occupancy"`
}

type Summary struct {
	From         string      `json:"from"`
	To           string      `json:"to"`
	Revenue      int64       `json:"revenue"`
	Bookings     int         `json:"bookings"`
	Hours        int         `json:"hours"`
	Occupancy    float64     `json:"occupancy"`
	Cancelled    int         `json:"cancelled"`
	Expired      int         `json:"expired"`
	PeakShare    float64     `json:"peak_share"` // share of revenue from peak hours, by booking start
	OpenHours    int         `json:"open_hours"` // court-hours available in the period
	Days         []DayStat   `json:"days"`
	Courts       []CourtStat `json:"courts"`
	Heatmap      []HeatCell  `json:"heatmap"`
	PendingCount int         `json:"pending_count"` // unpaid holds right now, any date
}

// Summary reports on confirmed bookings by the date they take place, in the
// venue's timezone.
func (s *Store) Summary(ctx context.Context, from, to time.Time, v domain.Venue) (Summary, error) {
	openHour, closeHour := v.OpenHour, v.CloseHour
	if _, err := s.ExpireHolds(ctx); err != nil {
		return Summary{}, err
	}
	f, t := from.Format("2006-01-02"), to.Format("2006-01-02")
	out := Summary{From: f, To: t, Days: []DayStat{}, Courts: []CourtStat{}, Heatmap: []HeatCell{}}
	perDay := closeHour - openHour
	days := int(to.Sub(from).Hours()/24) + 1

	const inRange = `(b.starts_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date`

	err := s.pool.QueryRow(ctx, `
		SELECT coalesce(sum(total) FILTER (WHERE status = 'confirmed'), 0),
		       count(*) FILTER (WHERE status = 'confirmed'),
		       coalesce(sum(hours) FILTER (WHERE status = 'confirmed'), 0),
		       count(*) FILTER (WHERE status = 'cancelled'),
		       count(*) FILTER (WHERE status = 'expired')
		FROM bookings b WHERE `+inRange, s.tz, f, t).
		Scan(&out.Revenue, &out.Bookings, &out.Hours, &out.Cancelled, &out.Expired)
	if err != nil {
		return out, err
	}
	if err := s.pool.QueryRow(ctx, `SELECT count(*) FROM bookings WHERE status = 'pending' AND hold_expires_at > now()`).Scan(&out.PendingCount); err != nil {
		return out, err
	}

	// Daily series, including days without bookings.
	rows, err := s.pool.Query(ctx, `
		SELECT d::date::text,
		       coalesce(sum(b.total), 0), count(b.id), coalesce(sum(b.hours), 0)
		FROM generate_series($2::date, $3::date, interval '1 day') d
		LEFT JOIN bookings b ON b.status = 'confirmed' AND (b.starts_at AT TIME ZONE $1)::date = d::date
		GROUP BY d ORDER BY d`, s.tz, f, t)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var d DayStat
		if err := rows.Scan(&d.Date, &d.Revenue, &d.Bookings, &d.Hours); err != nil {
			rows.Close()
			return out, err
		}
		out.Days = append(out.Days, d)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}

	// Per court: active courts, plus inactive ones that had bookings.
	rows, err = s.pool.Query(ctx, `
		SELECT c.id, c.name, c.sport, count(b.id), coalesce(sum(b.hours), 0), coalesce(sum(b.total), 0)
		FROM courts c
		LEFT JOIN bookings b ON b.court_id = c.id AND b.status = 'confirmed' AND `+inRange+`
		GROUP BY c.id
		HAVING c.active OR count(b.id) > 0
		ORDER BY c.sort_order, c.name`, s.tz, f, t)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var c CourtStat
		if err := rows.Scan(&c.ID, &c.Name, &c.Sport, &c.Bookings, &c.Hours, &c.Revenue); err != nil {
			rows.Close()
			return out, err
		}
		if open := days * perDay; open > 0 {
			c.Occupancy = float64(c.Hours) / float64(open)
		}
		out.Courts = append(out.Courts, c)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	out.OpenHours = days * perDay * len(out.Courts)
	if out.OpenHours > 0 {
		out.Occupancy = float64(out.Hours) / float64(out.OpenHours)
	}

	// Heatmap: expand each booking into its hours, group by local weekday and hour.
	rows, err = s.pool.Query(ctx, `
		SELECT extract(isodow FROM h)::int, extract(hour FROM h)::int, count(*)
		FROM bookings b,
		     LATERAL generate_series(b.starts_at, b.ends_at - interval '1 hour', interval '1 hour') AS g(slot),
		     LATERAL (SELECT g.slot AT TIME ZONE $1) AS l(h)
		WHERE b.status = 'confirmed' AND `+inRange+`
		GROUP BY 1, 2`, s.tz, f, t)
	if err != nil {
		return out, err
	}
	booked := map[[2]int]int{}
	for rows.Next() {
		var wd, hr, n int
		if err := rows.Scan(&wd, &hr, &n); err != nil {
			rows.Close()
			return out, err
		}
		booked[[2]int{wd, hr}] = n
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	// How many of each weekday the period contains.
	weekdays := map[int]int{}
	for d := from; !d.After(to); d = d.AddDate(0, 0, 1) {
		wd := int(d.Weekday())
		if wd == 0 {
			wd = 7
		}
		weekdays[wd]++
	}
	courts := len(out.Courts)
	for wd := 1; wd <= 7; wd++ {
		for hr := openHour; hr < closeHour; hr++ {
			c := HeatCell{Weekday: wd, Hour: hr, Hours: booked[[2]int{wd, hr}]}
			if possible := weekdays[wd] * courts; possible > 0 {
				c.Occupancy = float64(c.Hours) / float64(possible)
			}
			out.Heatmap = append(out.Heatmap, c)
		}
	}

	// Revenue from peak hours (weekday evenings, weekends), by booking start.
	var peak int64
	if err := s.pool.QueryRow(ctx, `
		SELECT coalesce(sum(total), 0) FROM bookings b
		WHERE status = 'confirmed' AND `+inRange+`
		  AND (extract(isodow FROM b.starts_at AT TIME ZONE $1) >= 6 OR extract(hour FROM b.starts_at AT TIME ZONE $1) >= $4)`,
		s.tz, f, t, v.PeakFromHour).Scan(&peak); err != nil {
		return out, err
	}
	if out.Revenue > 0 {
		out.PeakShare = float64(peak) / float64(out.Revenue)
	}
	return out, nil
}
