package api_test

// Integration tests: they run the real router against a real PostgreSQL
// database. Set TEST_DATABASE_URL to a throwaway database whose name contains
// "test" (the schema is wiped first). Without it the tests are skipped.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yantinurhayati21/booking/backend/internal/api"
	"github.com/yantinurhayati21/booking/backend/internal/auth"
	"github.com/yantinurhayati21/booking/backend/internal/db"
	"github.com/yantinurhayati21/booking/backend/internal/domain"
	"github.com/yantinurhayati21/booking/backend/internal/store"
)

var jakarta, _ = time.LoadLocation("Asia/Jakarta")
var venue = domain.DefaultVenue(jakarta)

type env struct {
	t     *testing.T
	srv   *httptest.Server
	pool  *pgxpool.Pool
	st    *store.Store
	admin *client
	guest *client
	n     int
}

type client struct {
	t     *testing.T
	base  string
	token string
	id    float64
}

func (c *client) do(method, path string, body any) (int, map[string]any) {
	c.t.Helper()
	var r io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		r = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, c.base+path, r)
	req.Header.Set("Content-Type", "application/json")
	if c.token != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		c.t.Error(err)
		return 0, nil
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	out := map[string]any{}
	if len(raw) > 0 && raw[0] == '{' {
		_ = json.Unmarshal(raw, &out)
	} else if len(raw) > 0 {
		var arr []any
		_ = json.Unmarshal(raw, &arr)
		out["items"] = arr
	}
	return res.StatusCode, out
}

func (c *client) must(want int, method, path string, body any) map[string]any {
	c.t.Helper()
	code, out := c.do(method, path, body)
	if code != want {
		c.t.Fatalf("%s %s: want %d, got %d %v", method, path, want, code, out)
	}
	return out
}

func setup(t *testing.T) *env {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set; skipping integration tests")
	}
	if !strings.Contains(url, "test") {
		t.Fatal("refusing to wipe a database whose URL does not contain \"test\"")
	}
	ctx := context.Background()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	pool, err := db.Connect(ctx, url, log)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(ctx, `DROP SCHEMA public CASCADE; CREATE SCHEMA public;`); err != nil {
		t.Fatal(err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	st := store.New(pool, "Asia/Jakarta")
	srv := httptest.NewServer(api.NewRouter(api.Deps{
		Store:       st,
		Tokens:      auth.NewTokenManager("test-secret", time.Hour),
		Logger:      log,
		CORSOrigins: []string{"http://localhost:5175"},
		Venue:       venue,
		MaxPending:  3,
	}))
	t.Cleanup(srv.Close)

	hash, _ := auth.HashPassword("password123")
	if _, err := st.CreateUser(ctx, "Admin", "admin@test.local", "", hash, "admin"); err != nil {
		t.Fatal(err)
	}
	e := &env{t: t, srv: srv, pool: pool, st: st, guest: &client{t: t, base: srv.URL}}
	e.admin = e.login("admin@test.local")
	return e
}

func (e *env) login(email string) *client {
	c := &client{t: e.t, base: e.srv.URL}
	out := c.must(200, "POST", "/api/auth/login", map[string]string{"email": email, "password": "password123"})
	c.token = out["token"].(string)
	c.id = out["user"].(map[string]any)["id"].(float64)
	return c
}

// customer registers a new customer and returns a signed-in client.
func (e *env) customer() *client {
	e.n++
	c := &client{t: e.t, base: e.srv.URL}
	out := c.must(201, "POST", "/api/auth/register", map[string]string{
		"name": fmt.Sprintf("Pelanggan %d", e.n), "email": fmt.Sprintf("p%d@test.local", e.n),
		"phone": fmt.Sprintf("0812000000%02d", e.n), "password": "password123",
	})
	c.token = out["token"].(string)
	c.id = out["user"].(map[string]any)["id"].(float64)
	return c
}

func (e *env) court(name string, normal, peak int64) float64 {
	e.t.Helper()
	out := e.admin.must(201, "POST", "/api/courts", map[string]any{"name": name, "sport": "futsal", "price_hour": normal, "peak_price_hour": peak})
	return out["id"].(float64)
}

// day returns a date n days from today in the venue's timezone.
func day(n int) string { return venue.Today(time.Now()).AddDate(0, 0, n).Format("2006-01-02") }

func book(court float64, date string, hour, hours int) map[string]any {
	return map[string]any{"court_id": court, "date": date, "start_hour": hour, "hours": hours}
}

func fields(out map[string]any) map[string]any {
	e, _ := out["error"].(map[string]any)
	f, _ := e["fields"].(map[string]any)
	return f
}

func errCode(out map[string]any) string {
	e, _ := out["error"].(map[string]any)
	s, _ := e["code"].(string)
	return s
}

// slotAt finds one court's slot at an hour in an availability response.
func slotAt(t *testing.T, out map[string]any, court float64, hour int) map[string]any {
	t.Helper()
	for _, c := range out["courts"].([]any) {
		cm := c.(map[string]any)
		if cm["id"].(float64) != court {
			continue
		}
		for _, s := range cm["slots"].([]any) {
			sm := s.(map[string]any)
			if int(sm["hour"].(float64)) == hour {
				return sm
			}
		}
	}
	t.Fatalf("no slot for court %v at %d", court, hour)
	return nil
}

func TestAuth(t *testing.T) {
	e := setup(t)
	code, out := e.guest.do("POST", "/api/auth/register", map[string]string{"name": "R", "email": "bad", "phone": "123", "password": "short"})
	if code != 422 || len(fields(out)) != 4 {
		t.Fatalf("invalid register: %d %v", code, out)
	}
	// A guest cannot make themselves admin.
	code, _ = e.guest.do("POST", "/api/auth/register", map[string]string{"name": "Rina", "email": "r@test.local", "phone": "081234567890", "password": "password123", "role": "admin"})
	if code != 400 {
		t.Fatalf("register with role: want 400, got %d", code)
	}
	c := e.customer()
	me := c.must(200, "GET", "/api/auth/me", nil)
	if me["role"] != "customer" || me["password_hash"] != nil {
		t.Fatalf("me: %v", me)
	}
	code, out = e.guest.do("POST", "/api/auth/register", map[string]string{"name": "Lagi", "email": "P1@Test.Local", "phone": "081234567890", "password": "password123"})
	if code != 422 || fields(out)["email"] == nil {
		t.Fatalf("duplicate email (other case): %d %v", code, out)
	}
	if code, _ := e.guest.do("POST", "/api/auth/login", map[string]string{"email": "p1@test.local", "password": "wrong-pass"}); code != 401 {
		t.Fatalf("wrong password: %d", code)
	}
	if code, _ := e.guest.do("GET", "/api/bookings", nil); code != 401 {
		t.Fatalf("no token: %d", code)
	}
	for _, p := range []struct{ m, path string }{{"POST", "/api/courts"}, {"GET", "/api/reports/summary"}, {"POST", "/api/bookings/1/confirm"}} {
		if code, _ := c.do(p.m, p.path, map[string]any{}); code != 403 {
			t.Fatalf("customer %s %s: want 403, got %d", p.m, p.path, code)
		}
	}
	// An expired or forged token on a public page is ignored, not an error.
	bad := &client{t: t, base: e.srv.URL, token: "garbage"}
	bad.must(200, "GET", "/api/availability?date="+day(1), nil)
}

func TestBookingFlowAndPrivacy(t *testing.T) {
	e := setup(t)
	court := e.court("Futsal A", 150_000, 200_000)
	rina, budi := e.customer(), e.customer()
	date := day(3)

	b := rina.must(201, "POST", "/api/bookings", book(court, date, 16, 2))
	start, _ := venue.ParseDate(date)
	want, _ := venue.Quote(domain.Prices{Normal: 150_000, Peak: 200_000}, start.Add(16*time.Hour), 2)
	if b["total"].(float64) != float64(want) || b["status"] != "pending" || b["hold_expires_at"] == nil {
		t.Fatalf("booking: %v (want total %d)", b, want)
	}
	if !strings.HasPrefix(b["code"].(string), "SL-") || b["customer_name"] != "Pelanggan 1" {
		t.Fatalf("code/name: %v", b)
	}
	hold, _ := time.Parse(time.RFC3339Nano, b["hold_expires_at"].(string))
	if d := time.Until(hold); d < 55*time.Minute || d > 61*time.Minute {
		t.Fatalf("hold should be about an hour, is %v", d)
	}
	id := fmt.Sprint(b["id"])

	// Who sees what on the schedule.
	q := "/api/availability?date=" + date
	if s := slotAt(t, e.guest.must(200, "GET", q, nil), court, 17); s["status"] != "held" || s["booking"] != nil {
		t.Fatalf("guest view leaks details: %v", s)
	}
	if s := slotAt(t, budi.must(200, "GET", q, nil), court, 16); s["status"] != "held" || s["booking"] != nil {
		t.Fatalf("other customer view: %v", s)
	}
	if s := slotAt(t, rina.must(200, "GET", q, nil), court, 16); s["status"] != "mine" || s["booking"] == nil {
		t.Fatalf("own view: %v", s)
	}
	if s := slotAt(t, e.admin.must(200, "GET", q, nil), court, 17); s["booking"].(map[string]any)["customer_phone"] != "081200000001" {
		t.Fatalf("admin view: %v", s)
	}
	if s := slotAt(t, e.guest.must(200, "GET", q, nil), court, 18); s["status"] != "free" {
		t.Fatalf("slot after booking should be free: %v", s)
	}

	// Overlap is refused; touching (ends 18:00, starts 18:00) is fine.
	code, out := budi.do("POST", "/api/bookings", book(court, date, 17, 2))
	if code != 409 || errCode(out) != "slot_taken" {
		t.Fatalf("overlap: %d %v", code, out)
	}
	budi.must(201, "POST", "/api/bookings", book(court, date, 18, 1))

	// Customers only see their own bookings.
	if code, _ := budi.do("GET", "/api/bookings/"+id, nil); code != 404 {
		t.Fatalf("other customer's booking: %d", code)
	}
	if code, _ := budi.do("POST", "/api/bookings/"+id+"/cancel", map[string]string{}); code != 404 {
		t.Fatalf("cancel other customer's booking: %d", code)
	}
	if l := budi.must(200, "GET", "/api/bookings", nil); l["total"].(float64) != 1 {
		t.Fatalf("budi list: %v", l)
	}
	if l := e.admin.must(200, "GET", "/api/bookings?q=pelanggan%201", nil); l["total"].(float64) != 1 {
		t.Fatalf("admin search: %v", l)
	}

	// Admin confirms payment.
	c := e.admin.must(200, "POST", "/api/bookings/"+id+"/confirm", nil)
	if c["status"] != "confirmed" || c["paid_at"] == nil || c["hold_expires_at"] != nil {
		t.Fatalf("confirm: %v", c)
	}
	if code, _ := e.admin.do("POST", "/api/bookings/"+id+"/confirm", nil); code != 422 {
		t.Fatalf("confirm twice: %d", code)
	}
	if s := slotAt(t, e.guest.must(200, "GET", q, nil), court, 16); s["status"] != "booked" {
		t.Fatalf("after payment: %v", s)
	}
}

// TestNoDoubleBookingUnderConcurrency: 20 customers press "Book" for the same
// court at the same moment, with different but overlapping times. Exactly one
// may win; the database constraint decides, not application code.
func TestNoDoubleBookingUnderConcurrency(t *testing.T) {
	e := setup(t)
	court := e.court("Futsal A", 150_000, 200_000)
	date := day(5)
	clients := make([]*client, 20)
	for i := range clients {
		clients[i] = e.customer()
	}
	for round := 0; round < 3; round++ {
		if _, err := e.pool.Exec(context.Background(), `DELETE FROM bookings`); err != nil {
			t.Fatal(err)
		}
		var wg sync.WaitGroup
		codes := make([]int, len(clients))
		start := make(chan struct{})
		for i, c := range clients {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				// 19-21, 20-21, 19-20 and 20-22: every pair overlaps 19:00-21:00 somewhere.
				req := [][2]int{{19, 2}, {20, 1}, {19, 1}, {20, 2}}[i%4]
				codes[i], _ = c.do("POST", "/api/bookings", book(court, date, req[0], req[1]))
			}()
		}
		close(start)
		wg.Wait()
		won, lost := 0, 0
		for _, c := range codes {
			switch c {
			case 201:
				won++
			case 409:
				lost++
			default:
				t.Fatalf("unexpected status %d", c)
			}
		}
		var active int
		_ = e.pool.QueryRow(context.Background(), `SELECT count(*) FROM bookings WHERE status IN ('pending','confirmed')`).Scan(&active)
		// 19-20 and 20-21 do not overlap each other, so at most two can win,
		// and only if they are exactly those two.
		var overlapping int
		_ = e.pool.QueryRow(context.Background(), `
			SELECT count(*) FROM bookings a JOIN bookings b ON a.id < b.id AND a.court_id = b.court_id
			WHERE tstzrange(a.starts_at, a.ends_at) && tstzrange(b.starts_at, b.ends_at)`).Scan(&overlapping)
		if overlapping != 0 || won != active || won < 1 || won > 2 || won+lost != 20 {
			t.Fatalf("round %d: won=%d lost=%d active=%d overlapping=%d", round, won, lost, active, overlapping)
		}
	}
}

func TestHoldExpiry(t *testing.T) {
	e := setup(t)
	court := e.court("Futsal A", 150_000, 200_000)
	rina, budi := e.customer(), e.customer()
	date := day(2)
	b := rina.must(201, "POST", "/api/bookings", book(court, date, 10, 1))
	id := fmt.Sprint(b["id"])
	if code, _ := budi.do("POST", "/api/bookings", book(court, date, 10, 1)); code != 409 {
		t.Fatalf("held slot should be taken: %d", code)
	}
	// Payment window runs out.
	if _, err := e.pool.Exec(context.Background(), `UPDATE bookings SET hold_expires_at = now() - interval '1 second' WHERE id = $1`, b["id"]); err != nil {
		t.Fatal(err)
	}
	if s := slotAt(t, e.guest.must(200, "GET", "/api/availability?date="+date, nil), court, 10); s["status"] != "free" {
		t.Fatalf("expired hold should free the slot: %v", s)
	}
	budi.must(201, "POST", "/api/bookings", book(court, date, 10, 1))
	if got := rina.must(200, "GET", "/api/bookings/"+id, nil); got["status"] != "expired" {
		t.Fatalf("rina's booking: %v", got)
	}
	code, out := e.admin.do("POST", "/api/bookings/"+id+"/confirm", nil)
	if code != 422 || !strings.Contains(fmt.Sprint(fields(out)["status"]), "lewat") {
		t.Fatalf("confirm expired: %d %v", code, out)
	}
}

func TestCancelRules(t *testing.T) {
	e := setup(t)
	court := e.court("Futsal A", 150_000, 200_000)
	rina := e.customer()

	// Unpaid: the customer can cancel; the slot is free again.
	p := rina.must(201, "POST", "/api/bookings", book(court, day(2), 9, 1))
	c := rina.must(200, "POST", fmt.Sprintf("/api/bookings/%v/cancel", p["id"]), map[string]string{})
	if c["status"] != "cancelled" || c["cancelled_by"] != "customer" {
		t.Fatalf("cancel: %v", c)
	}
	if code, _ := rina.do("POST", fmt.Sprintf("/api/bookings/%v/cancel", p["id"]), map[string]string{}); code != 422 {
		t.Fatalf("cancel twice: %d", code)
	}
	rina.must(201, "POST", "/api/bookings", book(court, day(2), 9, 1))

	// Paid, days ahead: allowed.
	far := rina.must(201, "POST", "/api/bookings", book(court, day(6), 9, 1))
	e.admin.must(200, "POST", fmt.Sprintf("/api/bookings/%v/confirm", far["id"]), nil)
	rina.must(200, "POST", fmt.Sprintf("/api/bookings/%v/cancel", far["id"]), map[string]string{"reason": "Tim tidak lengkap"})

	// Paid, starts in 3 hours: only the admin can cancel, and needs a reason.
	uid := int64(rina.id)
	start := time.Now().Truncate(time.Hour).Add(3 * time.Hour)
	soon, err := e.st.CreateBooking(context.Background(), store.NewBooking{
		CourtID: int64(court), UserID: &uid, CustomerName: "Pelanggan 1", Start: start, End: start.Add(time.Hour),
		Hours: 1, Total: 150_000, Status: domain.StatusConfirmed, CreatedBy: uid,
	})
	if err != nil {
		t.Fatal(err)
	}
	path := fmt.Sprintf("/api/bookings/%d/cancel", soon.ID)
	code, out := rina.do("POST", path, map[string]string{})
	if code != 422 || !strings.Contains(fmt.Sprint(fields(out)["status"]), "24 jam") {
		t.Fatalf("late cancel by customer: %d %v", code, out)
	}
	if code, out := e.admin.do("POST", path, map[string]string{"reason": " "}); code != 422 || fields(out)["reason"] == nil {
		t.Fatalf("admin cancel without reason: %d %v", code, out)
	}
	c = e.admin.must(200, "POST", path, map[string]string{"reason": "Lapangan diperbaiki"})
	if c["cancelled_by"] != "admin" || c["cancel_reason"] != "Lapangan diperbaiki" {
		t.Fatalf("admin cancel: %v", c)
	}
}

func TestMaxPendingPerCustomer(t *testing.T) {
	e := setup(t)
	court := e.court("Futsal A", 150_000, 200_000)
	rina := e.customer()
	var first map[string]any
	for h := 8; h < 11; h++ {
		b := rina.must(201, "POST", "/api/bookings", book(court, day(4), h, 1))
		if first == nil {
			first = b
		}
	}
	code, out := rina.do("POST", "/api/bookings", book(court, day(4), 12, 1))
	if code != 409 || errCode(out) != "too_many_pending" {
		t.Fatalf("4th unpaid booking: %d %v", code, out)
	}
	e.admin.must(200, "POST", fmt.Sprintf("/api/bookings/%v/confirm", first["id"]), nil)
	rina.must(201, "POST", "/api/bookings", book(court, day(4), 12, 1))
	// Staff walk-ins are not limited.
	for h := 13; h < 18; h++ {
		e.admin.must(201, "POST", "/api/bookings", map[string]any{"court_id": court, "date": day(4), "start_hour": h, "hours": 1, "customer_name": "Walk-in"})
	}
}

func TestBookingValidation(t *testing.T) {
	e := setup(t)
	court := e.court("Futsal A", 150_000, 200_000)
	rina := e.customer()
	cases := []struct {
		name  string
		body  map[string]any
		field string
	}{
		{"yesterday", book(court, day(-1), 10, 1), "date"},
		{"before opening", book(court, day(1), 6, 1), "start_hour"},
		{"past closing", book(court, day(1), 22, 2), "hours"},
		{"too long", book(court, day(1), 10, 5), "hours"},
		{"too far ahead", book(court, day(31), 10, 1), "date"},
		{"no court", book(0, day(1), 10, 1), "court_id"},
		{"unknown court", book(999, day(1), 10, 1), "court_id"},
		{"customer books for someone else", map[string]any{"court_id": court, "date": day(1), "start_hour": 10, "hours": 1, "customer_name": "Orang lain"}, "customer_name"},
	}
	for _, c := range cases {
		code, out := rina.do("POST", "/api/bookings", c.body)
		if code != 422 || fields(out)[c.field] == nil {
			t.Errorf("%s: want 422 on %s, got %d %v", c.name, c.field, code, out)
		}
	}
	// The client cannot set the price.
	b := book(court, day(1), 10, 1)
	b["total"] = 1
	if code, _ := rina.do("POST", "/api/bookings", b); code != 400 {
		t.Errorf("total in request: want 400, got %d", code)
	}
	// Walk-ins need a name.
	if code, out := e.admin.do("POST", "/api/bookings", book(court, day(1), 10, 1)); code != 422 || fields(out)["customer_name"] == nil {
		t.Errorf("walk-in without name: %d %v", code, out)
	}
	w := e.admin.must(201, "POST", "/api/bookings", map[string]any{"court_id": court, "date": day(1), "start_hour": 10, "hours": 1, "customer_name": "Pak Joko", "customer_phone": "+62 812 9876 0002"})
	if w["status"] != "confirmed" || w["walk_in"] != true || w["customer_phone"] != "081298760002" {
		t.Errorf("walk-in: %v", w)
	}
	// Inactive court: hidden from the public and not bookable.
	e.admin.must(200, "PUT", fmt.Sprintf("/api/courts/%v", court), map[string]any{"name": "Futsal A", "sport": "futsal", "price_hour": 150_000, "peak_price_hour": 200_000, "active": false})
	if code, out := rina.do("POST", "/api/bookings", book(court, day(2), 10, 1)); code != 422 || fields(out)["court_id"] == nil {
		t.Errorf("inactive court: %d %v", code, out)
	}
	if code, _ := e.guest.do("GET", fmt.Sprintf("/api/courts/%v", court), nil); code != 404 {
		t.Errorf("guest sees inactive court: %d", code)
	}
	if l := e.guest.must(200, "GET", "/api/courts?all=1", nil); len(l["items"].([]any)) != 0 {
		t.Errorf("guest all=1 should still hide inactive: %v", l)
	}
	if l := e.admin.must(200, "GET", "/api/courts?all=1", nil); len(l["items"].([]any)) != 1 {
		t.Errorf("admin all=1: %v", l)
	}
}

func TestCourtValidation(t *testing.T) {
	e := setup(t)
	e.court("Futsal A", 150_000, 200_000)
	code, out := e.admin.do("POST", "/api/courts", map[string]any{"name": "futsal a", "sport": "futsal", "price_hour": 100_000})
	if code != 422 || fields(out)["name"] == nil {
		t.Fatalf("duplicate name (other case): %d %v", code, out)
	}
	code, out = e.admin.do("POST", "/api/courts", map[string]any{"name": "Badminton", "sport": "golf", "price_hour": 100_000, "peak_price_hour": 50_000})
	if code != 422 || fields(out)["sport"] == nil || fields(out)["peak_price_hour"] == nil {
		t.Fatalf("invalid court: %d %v", code, out)
	}
}

func TestReports(t *testing.T) {
	e := setup(t)
	court := e.court("Futsal A", 150_000, 200_000)
	e.court("Badminton 1", 50_000, 70_000)
	rina := e.customer()
	d := day(1)
	a := e.admin.must(201, "POST", "/api/bookings", map[string]any{"court_id": court, "date": d, "start_hour": 9, "hours": 2, "customer_name": "Walk-in"})
	b := rina.must(201, "POST", "/api/bookings", book(court, d, 12, 1))
	c := rina.must(201, "POST", "/api/bookings", book(court, d, 14, 1))
	e.admin.must(200, "POST", fmt.Sprintf("/api/bookings/%v/confirm", b["id"]), nil)
	rina.must(200, "POST", fmt.Sprintf("/api/bookings/%v/cancel", c["id"]), map[string]string{})

	s := e.admin.must(200, "GET", "/api/reports/summary?from="+d+"&to="+d, nil)
	revenue := a["total"].(float64) + b["total"].(float64)
	if s["revenue"].(float64) != revenue || s["bookings"].(float64) != 2 || s["hours"].(float64) != 3 || s["cancelled"].(float64) != 1 {
		t.Fatalf("summary: %v (want revenue %v)", s, revenue)
	}
	// 2 courts x 16 open hours.
	if s["open_hours"].(float64) != 32 || s["occupancy"].(float64) != 3.0/32 {
		t.Fatalf("occupancy: %v / %v", s["occupancy"], s["open_hours"])
	}
	if hm := s["heatmap"].([]any); len(hm) != 7*16 {
		t.Fatalf("heatmap cells: %d", len(hm))
	}
	if days := s["days"].([]any); len(days) != 1 {
		t.Fatalf("days: %v", days)
	}
	if code, _ := e.admin.do("GET", "/api/reports/summary?from="+day(2)+"&to="+day(1), nil); code != 400 {
		t.Fatalf("from after to: %d", code)
	}
	// Days with no bookings are still in the series.
	s = e.admin.must(200, "GET", "/api/reports/summary?from="+day(-3)+"&to="+d, nil)
	if days := s["days"].([]any); len(days) != 5 {
		t.Fatalf("days with gaps: %d", len(days))
	}
}

func TestCORSPreflight(t *testing.T) {
	e := setup(t)
	req, _ := http.NewRequest("OPTIONS", e.srv.URL+"/api/bookings", nil)
	req.Header.Set("Origin", "http://localhost:5175")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 204 || res.Header.Get("Access-Control-Allow-Origin") != "http://localhost:5175" {
		t.Fatalf("preflight: %d %v", res.StatusCode, res.Header)
	}
}
