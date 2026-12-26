// Package api wires HTTP routes to the store.
package api

import (
	"context"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"github.com/yantinurhayati21/booking/backend/internal/auth"
	"github.com/yantinurhayati21/booking/backend/internal/domain"
	"github.com/yantinurhayati21/booking/backend/internal/store"
)

type Deps struct {
	Store       *store.Store
	Tokens      *auth.TokenManager
	Logger      *slog.Logger
	CORSOrigins []string
	Venue       domain.Venue
	Now         func() time.Time // for tests; defaults to time.Now
	MaxPending  int              // unpaid bookings a customer may hold at once
}

type Server struct {
	store      *store.Store
	tokens     *auth.TokenManager
	log        *slog.Logger
	venue      domain.Venue
	now        func() time.Time
	maxPending int
}

func NewRouter(d Deps) http.Handler {
	s := &Server{store: d.Store, tokens: d.Tokens, log: d.Logger, venue: d.Venue, now: d.Now, maxPending: d.MaxPending}
	if s.now == nil {
		s.now = time.Now
	}
	r := chi.NewRouter()
	r.Use(middleware.RequestID, middleware.RealIP, s.logRequests, middleware.Recoverer, cors(d.CORSOrigins))

	r.Route("/api", func(r chi.Router) {
		r.Get("/health", s.health)
		r.Post("/auth/register", s.register)
		r.Post("/auth/login", s.login)

		// Public, with more detail for a signed-in admin.
		r.Group(func(r chi.Router) {
			r.Use(s.optionalAuth)
			r.Get("/venue", s.venueInfo)
			r.Get("/courts", s.listCourts)
			r.Get("/courts/{id}", s.getCourt)
			r.Get("/availability", s.availability)
		})

		r.Group(func(r chi.Router) {
			r.Use(s.requireAuth)
			r.Get("/auth/me", s.me)
			r.Post("/bookings", s.createBooking)
			r.Get("/bookings", s.listBookings) // customers only see their own
			r.Get("/bookings/{id}", s.getBooking)
			r.Post("/bookings/{id}/cancel", s.cancelBooking)

			r.Group(func(r chi.Router) {
				r.Use(s.requireAdmin)
				r.Post("/bookings/{id}/confirm", s.confirmBooking)
				r.Post("/courts", s.createCourt)
				r.Put("/courts/{id}", s.updateCourt)
				r.Get("/reports/summary", s.summary)
			})
		})
	})
	r.NotFound(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusNotFound, map[string]errorBody{"error": {Code: "not_found", Message: "Route not found"}})
	})
	return r
}

func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if err := s.store.Pool().Ping(ctx); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "degraded", "database": "down"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "database": "up"})
}

type ctxKey struct{}

func (s *Server) userFromToken(r *http.Request) (store.User, error) {
	raw, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || raw == "" {
		return store.User{}, errUnauthorized("Silakan masuk terlebih dahulu")
	}
	claims, err := s.tokens.Parse(raw)
	if err != nil {
		return store.User{}, errUnauthorized("Sesi habis, silakan masuk lagi")
	}
	// Re-read the user so a changed role takes effect immediately.
	u, err := s.store.UserByID(r.Context(), claims.UserID)
	if err != nil {
		return store.User{}, errUnauthorized("Akun tidak ditemukan")
	}
	return u, nil
}

func (s *Server) requireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u, err := s.userFromToken(r)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, u)))
	})
}

// optionalAuth attaches the user when a valid token is sent and otherwise
// carries on as a guest. A bad token is ignored, not an error, so an expired
// session never breaks the public schedule.
func (s *Server) optionalAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if u, err := s.userFromToken(r); err == nil {
			r = r.WithContext(context.WithValue(r.Context(), ctxKey{}, u))
		}
		next.ServeHTTP(w, r)
	})
}

// currentUser returns the signed-in user; ok is false for guests.
func currentUser(r *http.Request) (store.User, bool) {
	u, ok := r.Context().Value(ctxKey{}).(store.User)
	return u, ok
}

func isAdmin(r *http.Request) bool {
	u, ok := currentUser(r)
	return ok && u.Role == domain.RoleAdmin
}

func (s *Server) requireAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isAdmin(r) {
			s.fail(w, r, errForbidden())
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
		next.ServeHTTP(ww, r)
		s.log.Info("http", "method", r.Method, "path", r.URL.Path, "status", ww.Status(),
			"duration_ms", time.Since(start).Milliseconds())
	})
}

func cors(origins []string) func(http.Handler) http.Handler {
	allowAll := slices.Contains(origins, "*")
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			origin := r.Header.Get("Origin")
			if origin != "" && (allowAll || slices.Contains(origins, origin)) {
				h := w.Header()
				h.Set("Access-Control-Allow-Origin", origin)
				h.Add("Vary", "Origin")
				h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
				h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
				h.Set("Access-Control-Max-Age", "600")
			}
			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
