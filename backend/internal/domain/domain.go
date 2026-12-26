// Package domain holds SewaLapang's business rules: opening hours, slot
// validation, peak pricing and who may cancel what. It has no database or
// HTTP code, so every rule here is unit tested.
package domain

import (
	"errors"
	"fmt"
	"net/mail"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	RoleCustomer = "customer"
	RoleAdmin    = "admin"

	StatusPending   = "pending"   // waiting for payment, slot is held
	StatusConfirmed = "confirmed" // paid
	StatusCancelled = "cancelled"
	StatusExpired   = "expired" // not paid in time, slot released

	MaxHours = 4
)

var Sports = []string{"futsal", "badminton", "basket", "ruang"}

// FieldErrors maps a field name to a message shown next to that input.
// The API returns it as HTTP 422.
type FieldErrors map[string]string

func (f FieldErrors) Error() string {
	keys := make([]string, 0, len(f))
	for k := range f {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	parts := make([]string, 0, len(keys))
	for _, k := range keys {
		parts = append(parts, k+": "+f[k])
	}
	return "validation failed: " + strings.Join(parts, "; ")
}

func (f FieldErrors) OrNil() error {
	if len(f) == 0 {
		return nil
	}
	return f
}

// ErrSlotTaken is returned when the requested time overlaps an active booking.
var ErrSlotTaken = errors.New("slot already booked")

// ---------- venue rules ----------

// Venue describes opening hours and booking policy, in the venue's timezone.
type Venue struct {
	Loc          *time.Location
	OpenHour     int           // first bookable hour, e.g. 7 = 07:00
	CloseHour    int           // closing time, e.g. 23 = last slot 22:00-23:00
	PeakFromHour int           // weekday evenings from this hour are peak
	Hold         time.Duration // how long an unpaid booking holds the slot
	DaysAhead    int           // how far ahead customers can book
	CancelBefore time.Duration // customers may cancel a paid booking up to this long before it starts
}

func DefaultVenue(loc *time.Location) Venue {
	return Venue{Loc: loc, OpenHour: 7, CloseHour: 23, PeakFromHour: 17, Hold: time.Hour, DaysAhead: 30, CancelBefore: 24 * time.Hour}
}

// ParseDate reads YYYY-MM-DD as midnight in the venue's timezone.
func (v Venue) ParseDate(s string) (time.Time, error) {
	return time.ParseInLocation("2006-01-02", s, v.Loc)
}

// Today returns the venue's local date at midnight.
func (v Venue) Today(now time.Time) time.Time {
	n := now.In(v.Loc)
	return time.Date(n.Year(), n.Month(), n.Day(), 0, 0, 0, 0, v.Loc)
}

// IsPeak: weekends all day, weekdays from PeakFromHour.
func (v Venue) IsPeak(t time.Time) bool {
	t = t.In(v.Loc)
	if wd := t.Weekday(); wd == time.Saturday || wd == time.Sunday {
		return true
	}
	return t.Hour() >= v.PeakFromHour
}

// SlotRequest is what a customer picks: a date, a start hour and a length.
type SlotRequest struct {
	Date      string `json:"date"`
	StartHour int    `json:"start_hour"`
	Hours     int    `json:"hours"`
}

// Slot validates a request and returns its start and end. Staff may record a
// booking that already started but has not ended (a walk-in), and are not
// limited by DaysAhead.
func (v Venue) Slot(r SlotRequest, now time.Time, staff bool) (time.Time, time.Time, error) {
	errs := FieldErrors{}
	day, err := v.ParseDate(r.Date)
	if err != nil {
		errs["date"] = "Tanggal tidak valid"
		return time.Time{}, time.Time{}, errs
	}
	if r.Hours < 1 || r.Hours > MaxHours {
		errs["hours"] = fmt.Sprintf("Durasi 1-%d jam", MaxHours)
	}
	if r.StartHour < v.OpenHour || r.StartHour >= v.CloseHour {
		errs["start_hour"] = fmt.Sprintf("Jam buka %02d.00-%02d.00", v.OpenHour, v.CloseHour)
	} else if r.StartHour+r.Hours > v.CloseHour && errs["hours"] == "" {
		errs["hours"] = fmt.Sprintf("Lewat jam tutup %02d.00", v.CloseHour)
	}
	start := time.Date(day.Year(), day.Month(), day.Day(), r.StartHour, 0, 0, 0, v.Loc)
	end := start.Add(time.Duration(r.Hours) * time.Hour)

	today := v.Today(now)
	switch {
	case day.Before(today):
		errs["date"] = "Tanggal sudah lewat"
	case !staff && day.After(today.AddDate(0, 0, v.DaysAhead)):
		errs["date"] = fmt.Sprintf("Booking paling lambat %d hari ke depan", v.DaysAhead)
	case errs["start_hour"] == "" && !staff && !start.After(now):
		errs["start_hour"] = "Jam ini sudah lewat"
	case errs["start_hour"] == "" && staff && !end.After(now):
		errs["start_hour"] = "Waktu ini sudah selesai"
	}
	return start, end, errs.OrNil()
}

// ---------- pricing ----------

type Prices struct {
	Normal int64 `json:"price_hour"`
	Peak   int64 `json:"peak_price_hour"`
}

type PriceLine struct {
	Start time.Time `json:"start"`
	Peak  bool      `json:"peak"`
	Price int64     `json:"price"`
}

// Quote prices each hour separately, so 16:00-18:00 on a weekday is one
// normal hour plus one peak hour.
func (v Venue) Quote(p Prices, start time.Time, hours int) (int64, []PriceLine) {
	var total int64
	lines := make([]PriceLine, 0, hours)
	for i := range hours {
		t := start.Add(time.Duration(i) * time.Hour)
		l := PriceLine{Start: t, Peak: v.IsPeak(t), Price: p.Normal}
		if l.Peak {
			l.Price = p.Peak
		}
		total += l.Price
		lines = append(lines, l)
	}
	return total, lines
}

// ---------- cancelling ----------

// CanCancel says whether this actor may cancel a booking right now.
func (v Venue) CanCancel(status string, start, end, now time.Time, staff bool) error {
	switch status {
	case StatusCancelled, StatusExpired:
		return FieldErrors{"status": "Booking ini sudah tidak aktif"}
	}
	if staff {
		if !end.After(now) {
			return FieldErrors{"status": "Booking sudah selesai"}
		}
		return nil
	}
	if !start.After(now) {
		return FieldErrors{"status": "Booking sudah dimulai"}
	}
	if status == StatusConfirmed && start.Sub(now) < v.CancelBefore {
		return FieldErrors{"status": fmt.Sprintf("Booking yang sudah dibayar hanya bisa dibatalkan paling lambat %d jam sebelum mulai. Hubungi admin.", int(v.CancelBefore.Hours()))}
	}
	return nil
}

// ---------- input validation ----------

var phoneRe = regexp.MustCompile(`^08[0-9]{7,12}$`)

// NormalizePhone turns "+62 812-3456-789" or "62812..." into "0812...".
func NormalizePhone(s string) string {
	s = strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' || r == '+' {
			return r
		}
		return -1
	}, s)
	s = strings.TrimPrefix(s, "+")
	if strings.HasPrefix(s, "62") {
		s = "0" + s[2:]
	}
	return s
}

func ValidPhone(s string) bool { return phoneRe.MatchString(s) }

type RegisterInput struct {
	Name     string `json:"name"`
	Email    string `json:"email"`
	Phone    string `json:"phone"`
	Password string `json:"password"`
}

func (in *RegisterInput) Normalize() {
	in.Name = strings.Join(strings.Fields(in.Name), " ")
	in.Email = strings.ToLower(strings.TrimSpace(in.Email))
	in.Phone = NormalizePhone(in.Phone)
}

func (in RegisterInput) Validate() error {
	errs := FieldErrors{}
	if n := utf8.RuneCountInString(in.Name); n < 2 || n > 80 {
		errs["name"] = "Nama 2-80 karakter"
	}
	if a, err := mail.ParseAddress(in.Email); err != nil || a.Address != in.Email {
		errs["email"] = "Email tidak valid"
	}
	if !ValidPhone(in.Phone) {
		errs["phone"] = "Nomor HP tidak valid, contoh 081234567890"
	}
	if len(in.Password) < 8 || len(in.Password) > 72 {
		errs["password"] = "Kata sandi 8-72 karakter"
	}
	return errs.OrNil()
}

type CourtInput struct {
	Name        string `json:"name"`
	Sport       string `json:"sport"`
	Description string `json:"description"`
	PriceHour   int64  `json:"price_hour"`
	PeakPrice   int64  `json:"peak_price_hour"`
	Active      *bool  `json:"active"`
	SortOrder   int    `json:"sort_order"`
}

func (in *CourtInput) Normalize() {
	in.Name = strings.Join(strings.Fields(in.Name), " ")
	in.Sport = strings.ToLower(strings.TrimSpace(in.Sport))
	in.Description = strings.TrimSpace(in.Description)
	if in.Active == nil {
		t := true
		in.Active = &t
	}
	if in.PeakPrice == 0 {
		in.PeakPrice = in.PriceHour
	}
}

func (in CourtInput) Validate() error {
	errs := FieldErrors{}
	if n := utf8.RuneCountInString(in.Name); n < 2 || n > 60 {
		errs["name"] = "Nama 2-60 karakter"
	}
	if !slices.Contains(Sports, in.Sport) {
		errs["sport"] = "Pilih jenis lapangan"
	}
	if utf8.RuneCountInString(in.Description) > 300 {
		errs["description"] = "Deskripsi maksimal 300 karakter"
	}
	if in.PriceHour <= 0 || in.PriceHour > 100_000_000 {
		errs["price_hour"] = "Harga per jam harus lebih dari 0"
	}
	if in.PeakPrice < in.PriceHour || in.PeakPrice > 100_000_000 {
		errs["peak_price_hour"] = "Harga jam sibuk tidak boleh lebih murah dari harga normal"
	}
	return errs.OrNil()
}

// BookingInput is a booking request. Customers book for themselves; staff
// may record a walk-in by giving a customer name and phone.
type BookingInput struct {
	CourtID int64 `json:"court_id"`
	SlotRequest
	Note          string `json:"note"`
	CustomerName  string `json:"customer_name"`
	CustomerPhone string `json:"customer_phone"`
}

func (in *BookingInput) Normalize() {
	in.Note = strings.TrimSpace(in.Note)
	in.CustomerName = strings.Join(strings.Fields(in.CustomerName), " ")
	in.CustomerPhone = NormalizePhone(in.CustomerPhone)
}

func (in BookingInput) Validate(staff bool) error {
	errs := FieldErrors{}
	if in.CourtID <= 0 {
		errs["court_id"] = "Pilih lapangan"
	}
	if utf8.RuneCountInString(in.Note) > 200 {
		errs["note"] = "Catatan maksimal 200 karakter"
	}
	if staff {
		if n := utf8.RuneCountInString(in.CustomerName); n < 2 || n > 80 {
			errs["customer_name"] = "Isi nama pemesan"
		}
		if in.CustomerPhone != "" && !ValidPhone(in.CustomerPhone) {
			errs["customer_phone"] = "Nomor HP tidak valid"
		}
	} else if in.CustomerName != "" || in.CustomerPhone != "" {
		errs["customer_name"] = "Hanya admin yang bisa memesan atas nama orang lain"
	}
	return errs.OrNil()
}
