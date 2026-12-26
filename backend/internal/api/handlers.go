package api

import (
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/yantinurhayati21/booking/backend/internal/auth"
	"github.com/yantinurhayati21/booking/backend/internal/domain"
	"github.com/yantinurhayati21/booking/backend/internal/store"
)

const VenueName = "Arena Mitra Sport"

// ---------- auth ----------

type authResponse struct {
	Token     string     `json:"token"`
	ExpiresAt time.Time  `json:"expires_at"`
	User      store.User `json:"user"`
}

func (s *Server) issue(w http.ResponseWriter, r *http.Request, status int, u store.User) {
	tok, exp, err := s.tokens.Issue(auth.Claims{UserID: u.ID, Name: u.Name, Role: u.Role})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, status, authResponse{Token: tok, ExpiresAt: exp, User: u})
}

func (s *Server) register(w http.ResponseWriter, r *http.Request) {
	var in domain.RegisterInput
	if err := decode(w, r, &in); err != nil {
		s.fail(w, r, err)
		return
	}
	in.Normalize()
	if err := in.Validate(); err != nil {
		s.fail(w, r, err)
		return
	}
	hash, err := auth.HashPassword(in.Password)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	// Public sign-up always creates a customer; admins are seeded.
	u, err := s.store.CreateUser(r.Context(), in.Name, in.Email, in.Phone, hash, domain.RoleCustomer)
	if errors.Is(err, store.ErrConflict) {
		s.fail(w, r, domain.FieldErrors{"email": "Email ini sudah terdaftar. Silakan masuk."})
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.issue(w, r, http.StatusCreated, u)
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := decode(w, r, &in); err != nil {
		s.fail(w, r, err)
		return
	}
	u, err := s.store.UserByEmail(r.Context(), strings.TrimSpace(in.Email))
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		s.fail(w, r, err)
		return
	}
	// Same message for unknown email and wrong password.
	if err != nil || !auth.CheckPassword(u.PasswordHash, in.Password) {
		s.fail(w, r, errUnauthorized("Email atau kata sandi salah"))
		return
	}
	s.issue(w, r, http.StatusOK, u)
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	u, _ := currentUser(r)
	writeJSON(w, http.StatusOK, u)
}

// ---------- venue & courts ----------

func (s *Server) venueInfo(w http.ResponseWriter, r *http.Request) {
	v := s.venue
	now := s.now()
	writeJSON(w, http.StatusOK, map[string]any{
		"name":                VenueName,
		"timezone":            v.Loc.String(),
		"open_hour":           v.OpenHour,
		"close_hour":          v.CloseHour,
		"peak_from_hour":      v.PeakFromHour,
		"hold_minutes":        int(v.Hold.Minutes()),
		"days_ahead":          v.DaysAhead,
		"cancel_before_hours": int(v.CancelBefore.Hours()),
		"max_hours":           domain.MaxHours,
		"max_pending":         s.maxPending,
		"today":               v.Today(now).Format("2006-01-02"),
		"now":                 now,
	})
}

func (s *Server) listCourts(w http.ResponseWriter, r *http.Request) {
	all := r.URL.Query().Get("all") == "1" && isAdmin(r)
	courts, err := s.store.ListCourts(r.Context(), !all)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, courts)
}

func (s *Server) getCourt(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	c, err := s.store.GetCourt(r.Context(), id)
	if err == nil && !c.Active && !isAdmin(r) {
		err = store.ErrNotFound
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (s *Server) saveCourt(w http.ResponseWriter, r *http.Request, id int64) {
	var in domain.CourtInput
	if err := decode(w, r, &in); err != nil {
		s.fail(w, r, err)
		return
	}
	in.Normalize()
	if err := in.Validate(); err != nil {
		s.fail(w, r, err)
		return
	}
	var c store.Court
	var err error
	status := http.StatusOK
	if id == 0 {
		c, err = s.store.CreateCourt(r.Context(), in)
		status = http.StatusCreated
	} else {
		c, err = s.store.UpdateCourt(r.Context(), id, in)
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, status, c)
}

func (s *Server) createCourt(w http.ResponseWriter, r *http.Request) { s.saveCourt(w, r, 0) }

func (s *Server) updateCourt(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.saveCourt(w, r, id)
}

// ---------- availability ----------

type slotBooking struct {
	ID            int64      `json:"id"`
	Code          string     `json:"code"`
	CustomerName  string     `json:"customer_name"`
	CustomerPhone string     `json:"customer_phone"`
	Status        string     `json:"status"`
	HoldExpiresAt *time.Time `json:"hold_expires_at"`
	StartsAt      time.Time  `json:"starts_at"`
	Hours         int        `json:"hours"`
}

type slot struct {
	Hour  int       `json:"hour"`
	Start time.Time `json:"start"`
	// free, booked (paid), held (waiting for payment), mine (the caller's
	// own booking) or past.
	Status  string       `json:"status"`
	Price   int64        `json:"price"`
	Peak    bool         `json:"peak"`
	Booking *slotBooking `json:"booking,omitempty"` // admins: any booking; customers: only their own
}

type courtDay struct {
	store.Court
	Slots []slot `json:"slots"`
}

// availability returns every court's hourly slots for one date. Guests and
// customers see whether a slot is taken but never who took it.
func (s *Server) availability(w http.ResponseWriter, r *http.Request) {
	v := s.venue
	now := s.now()
	dateStr := r.URL.Query().Get("date")
	if dateStr == "" {
		dateStr = v.Today(now).Format("2006-01-02")
	}
	day, err := v.ParseDate(dateStr)
	if err != nil {
		s.fail(w, r, errBadRequest("date harus YYYY-MM-DD"))
		return
	}
	admin := isAdmin(r)
	u, signedIn := currentUser(r)

	courts, err := s.store.ListCourts(r.Context(), true)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	open := time.Date(day.Year(), day.Month(), day.Day(), v.OpenHour, 0, 0, 0, v.Loc)
	closeAt := time.Date(day.Year(), day.Month(), day.Day(), v.CloseHour, 0, 0, 0, v.Loc)
	bookings, err := s.store.ActiveBetween(r.Context(), open, closeAt)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	byCourt := map[int64][]store.Booking{}
	for _, b := range bookings {
		byCourt[b.Court.ID] = append(byCourt[b.Court.ID], b)
	}

	lastDay := v.Today(now).AddDate(0, 0, v.DaysAhead)
	out := make([]courtDay, 0, len(courts))
	for _, c := range courts {
		cd := courtDay{Court: c, Slots: make([]slot, 0, v.CloseHour-v.OpenHour)}
		for h := v.OpenHour; h < v.CloseHour; h++ {
			start := time.Date(day.Year(), day.Month(), day.Day(), h, 0, 0, 0, v.Loc)
			end := start.Add(time.Hour)
			sl := slot{Hour: h, Start: start, Status: "free", Peak: v.IsPeak(start), Price: c.PriceHour}
			if sl.Peak {
				sl.Price = c.PeakPrice
			}
			for _, b := range byCourt[c.ID] {
				if b.StartsAt.Before(end) && b.EndsAt.After(start) {
					mine := signedIn && b.UserID != nil && *b.UserID == u.ID
					switch {
					case mine:
						sl.Status = "mine"
					case b.Status == domain.StatusPending:
						sl.Status = "held"
					default:
						sl.Status = "booked"
					}
					if admin || mine {
						sl.Booking = &slotBooking{ID: b.ID, Code: b.Code, CustomerName: b.CustomerName, CustomerPhone: b.CustomerPhone,
							Status: b.Status, HoldExpiresAt: b.HoldExpiresAt, StartsAt: b.StartsAt, Hours: b.Hours}
						if !admin {
							sl.Booking.CustomerPhone = ""
						}
					}
					break
				}
			}
			if sl.Status == "free" {
				// Staff can still record a walk-in for the hour in progress.
				if (admin && !end.After(now)) || (!admin && !start.After(now)) || (!admin && day.After(lastDay)) {
					sl.Status = "past"
				}
			}
			cd.Slots = append(cd.Slots, sl)
		}
		out = append(out, cd)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"date":           day.Format("2006-01-02"),
		"bookable_until": lastDay.Format("2006-01-02"),
		"courts":         out,
	})
}

// ---------- bookings ----------

func (s *Server) createBooking(w http.ResponseWriter, r *http.Request) {
	u, _ := currentUser(r)
	staff := u.Role == domain.RoleAdmin
	var in domain.BookingInput
	if err := decode(w, r, &in); err != nil {
		s.fail(w, r, err)
		return
	}
	in.Normalize()
	if err := in.Validate(staff); err != nil {
		s.fail(w, r, err)
		return
	}
	court, err := s.store.GetCourt(r.Context(), in.CourtID)
	if errors.Is(err, store.ErrNotFound) || (err == nil && !court.Active) {
		s.fail(w, r, domain.FieldErrors{"court_id": "Lapangan tidak tersedia"})
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	now := s.now()
	start, end, err := s.venue.Slot(in.SlotRequest, now, staff)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	// The price always comes from the court, never from the request.
	total, _ := s.venue.Quote(court.Prices(), start, in.Hours)

	nb := store.NewBooking{
		CourtID: court.ID, Start: start, End: end, Hours: in.Hours, Total: total,
		Note: in.Note, CreatedBy: u.ID,
	}
	if staff {
		// Walk-in or phone booking, paid at the desk.
		nb.CustomerName, nb.CustomerPhone, nb.Status = in.CustomerName, in.CustomerPhone, domain.StatusConfirmed
	} else {
		hold := now.Add(s.venue.Hold)
		if hold.After(start) {
			hold = start // a booking that starts soon must be paid before it starts
		}
		nb.UserID, nb.CustomerName, nb.CustomerPhone = &u.ID, u.Name, u.Phone
		nb.Status, nb.HoldUntil, nb.MaxPending = domain.StatusPending, &hold, s.maxPending
	}
	b, err := s.store.CreateBooking(r.Context(), nb)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, b)
}

var bookingStatuses = []string{"", "active", domain.StatusPending, domain.StatusConfirmed, domain.StatusCancelled, domain.StatusExpired}

func (s *Server) listBookings(w http.ResponseWriter, r *http.Request) {
	u, _ := currentUser(r)
	q := r.URL.Query()
	page, size, err := paging(r)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	f := store.BookingFilter{Status: q.Get("status"), From: q.Get("from"), To: q.Get("to"), When: q.Get("when"), Query: q.Get("q"), Page: page, PageSize: size}
	if !slices.Contains(bookingStatuses, f.Status) {
		s.fail(w, r, errBadRequest("status tidak valid"))
		return
	}
	if !slices.Contains([]string{"", "upcoming", "past"}, f.When) {
		s.fail(w, r, errBadRequest("when harus upcoming atau past"))
		return
	}
	for _, d := range []string{f.From, f.To} {
		if d != "" {
			if _, err := s.venue.ParseDate(d); err != nil {
				s.fail(w, r, errBadRequest("Tanggal harus YYYY-MM-DD"))
				return
			}
		}
	}
	if f.CourtID, err = optionalID(r, "court_id"); err != nil {
		s.fail(w, r, err)
		return
	}
	if u.Role != domain.RoleAdmin {
		f.UserID = &u.ID
	}
	list, err := s.store.ListBookings(r.Context(), f)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

// loadBooking returns a booking the caller may see: admins see all,
// customers only their own (others look like they do not exist).
func (s *Server) loadBooking(r *http.Request) (store.Booking, error) {
	id, err := pathID(r)
	if err != nil {
		return store.Booking{}, err
	}
	if _, err := s.store.ExpireHolds(r.Context()); err != nil {
		return store.Booking{}, err
	}
	b, err := s.store.GetBooking(r.Context(), id)
	if err != nil {
		return b, err
	}
	u, _ := currentUser(r)
	if u.Role != domain.RoleAdmin && (b.UserID == nil || *b.UserID != u.ID) {
		return store.Booking{}, store.ErrNotFound
	}
	return b, nil
}

func (s *Server) getBooking(w http.ResponseWriter, r *http.Request) {
	b, err := s.loadBooking(r)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, b)
}

func (s *Server) cancelBooking(w http.ResponseWriter, r *http.Request) {
	b, err := s.loadBooking(r)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var in struct {
		Reason string `json:"reason"`
	}
	if err := decode(w, r, &in); err != nil {
		s.fail(w, r, err)
		return
	}
	in.Reason = strings.TrimSpace(in.Reason)
	u, _ := currentUser(r)
	staff := u.Role == domain.RoleAdmin
	switch {
	case staff && utf8.RuneCountInString(in.Reason) < 3:
		s.fail(w, r, domain.FieldErrors{"reason": "Tulis alasan pembatalan, akan dilihat pemesan"})
		return
	case utf8.RuneCountInString(in.Reason) > 200:
		s.fail(w, r, domain.FieldErrors{"reason": "Alasan maksimal 200 karakter"})
		return
	}
	now := s.now()
	out, err := s.store.Cancel(r.Context(), b.ID, u.ID, in.Reason, func(status string, start, end time.Time) error {
		return s.venue.CanCancel(status, start, end, now, staff)
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) confirmBooking(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	u, _ := currentUser(r)
	b, err := s.store.Confirm(r.Context(), id, u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, b)
}

// ---------- reports ----------

func (s *Server) summary(w http.ResponseWriter, r *http.Request) {
	v := s.venue
	today := v.Today(s.now())
	from, to := today.AddDate(0, 0, -29), today
	q := r.URL.Query()
	var err error
	if d := q.Get("from"); d != "" {
		if from, err = v.ParseDate(d); err != nil {
			s.fail(w, r, errBadRequest("from harus YYYY-MM-DD"))
			return
		}
	}
	if d := q.Get("to"); d != "" {
		if to, err = v.ParseDate(d); err != nil {
			s.fail(w, r, errBadRequest("to harus YYYY-MM-DD"))
			return
		}
	}
	if to.Before(from) {
		s.fail(w, r, errBadRequest("from harus sebelum to"))
		return
	}
	if to.Sub(from) > 366*24*time.Hour {
		s.fail(w, r, errBadRequest("Rentang maksimal 1 tahun"))
		return
	}
	sum, err := s.store.Summary(r.Context(), from, to, v)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, sum)
}
