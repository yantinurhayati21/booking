package domain

import (
	"errors"
	"testing"
	"time"
)

var jkt = time.FixedZone("WIB", 7*3600)
var venue = DefaultVenue(jkt)

// Monday 21 December 2026, 10:30 WIB.
var now = time.Date(2026, 12, 21, 10, 30, 0, 0, jkt)

func fieldErr(t *testing.T, err error, field string) {
	t.Helper()
	var fe FieldErrors
	if !errors.As(err, &fe) || fe[field] == "" {
		t.Fatalf("expected an error on %q, got %v", field, err)
	}
}

func TestSlotValid(t *testing.T) {
	start, end, err := venue.Slot(SlotRequest{Date: "2026-12-21", StartHour: 19, Hours: 2}, now, false)
	if err != nil {
		t.Fatal(err)
	}
	if start.Hour() != 19 || end.Sub(start) != 2*time.Hour || start.Location() != jkt {
		t.Fatalf("got %v - %v", start, end)
	}
	// 19:00 WIB is 12:00 UTC.
	if start.UTC().Hour() != 12 {
		t.Fatalf("timezone not applied: %v", start.UTC())
	}
}

func TestSlotRules(t *testing.T) {
	cases := []struct {
		name  string
		r     SlotRequest
		field string
	}{
		{"bad date", SlotRequest{Date: "21-12-2026", StartHour: 10, Hours: 1}, "date"},
		{"before opening", SlotRequest{Date: "2026-12-22", StartHour: 6, Hours: 1}, "start_hour"},
		{"at closing", SlotRequest{Date: "2026-12-22", StartHour: 23, Hours: 1}, "start_hour"},
		{"runs past closing", SlotRequest{Date: "2026-12-22", StartHour: 21, Hours: 3}, "hours"},
		{"zero hours", SlotRequest{Date: "2026-12-22", StartHour: 10, Hours: 0}, "hours"},
		{"too long", SlotRequest{Date: "2026-12-22", StartHour: 10, Hours: 5}, "hours"},
		{"yesterday", SlotRequest{Date: "2026-12-20", StartHour: 10, Hours: 1}, "date"},
		{"earlier today", SlotRequest{Date: "2026-12-21", StartHour: 10, Hours: 1}, "start_hour"},
		{"too far ahead", SlotRequest{Date: "2027-01-21", StartHour: 10, Hours: 1}, "date"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			_, _, err := venue.Slot(c.r, now, false)
			fieldErr(t, err, c.field)
		})
	}
}

func TestSlotLastAllowedDay(t *testing.T) {
	if _, _, err := venue.Slot(SlotRequest{Date: "2027-01-20", StartHour: 10, Hours: 1}, now, false); err != nil {
		t.Fatalf("30 days ahead should be allowed: %v", err)
	}
}

func TestSlotStaffMayRecordWalkInThatStarted(t *testing.T) {
	// 10:00-12:00 started at 10:00; it is 10:30. Staff can still record it.
	if _, _, err := venue.Slot(SlotRequest{Date: "2026-12-21", StartHour: 10, Hours: 2}, now, true); err != nil {
		t.Fatalf("staff walk-in: %v", err)
	}
	// 09:00-10:00 is already over, even for staff.
	_, _, err := venue.Slot(SlotRequest{Date: "2026-12-21", StartHour: 9, Hours: 1}, now, true)
	fieldErr(t, err, "start_hour")
	// Staff are not limited to 30 days ahead.
	if _, _, err := venue.Slot(SlotRequest{Date: "2027-03-01", StartHour: 10, Hours: 1}, now, true); err != nil {
		t.Fatalf("staff far ahead: %v", err)
	}
}

func TestIsPeak(t *testing.T) {
	cases := map[time.Time]bool{
		time.Date(2026, 12, 21, 16, 0, 0, 0, jkt): false, // Monday afternoon
		time.Date(2026, 12, 21, 17, 0, 0, 0, jkt): true,  // Monday evening
		time.Date(2026, 12, 26, 8, 0, 0, 0, jkt):  true,  // Saturday morning
		time.Date(2026, 12, 27, 8, 0, 0, 0, jkt):  true,  // Sunday
		// 10:00 UTC on Monday is 17:00 in Jakarta: peak.
		time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC): true,
	}
	for at, want := range cases {
		if got := venue.IsPeak(at); got != want {
			t.Errorf("IsPeak(%v) = %v, want %v", at, got, want)
		}
	}
}

func TestQuoteSplitsNormalAndPeakHours(t *testing.T) {
	p := Prices{Normal: 150_000, Peak: 200_000}
	start := time.Date(2026, 12, 21, 16, 0, 0, 0, jkt)
	total, lines := venue.Quote(p, start, 2)
	if total != 350_000 {
		t.Fatalf("total %d, want 350000", total)
	}
	if len(lines) != 2 || lines[0].Peak || !lines[1].Peak || lines[1].Start.Hour() != 17 {
		t.Fatalf("lines: %+v", lines)
	}
}

func TestCanCancel(t *testing.T) {
	soon := now.Add(3 * time.Hour)        // starts in 3 hours
	later := now.Add(48 * time.Hour)      // starts in 2 days
	started := now.Add(-30 * time.Minute) // started half an hour ago
	cases := []struct {
		name    string
		status  string
		start   time.Time
		staff   bool
		allowed bool
	}{
		{"customer, unpaid, soon", StatusPending, soon, false, true},
		{"customer, paid, in 2 days", StatusConfirmed, later, false, true},
		{"customer, paid, in 3 hours", StatusConfirmed, soon, false, false},
		{"customer, already started", StatusPending, started, false, false},
		{"staff, paid, in 3 hours", StatusConfirmed, soon, true, true},
		{"staff, running now", StatusConfirmed, started, true, true},
		{"already cancelled", StatusCancelled, later, true, false},
		{"expired", StatusExpired, later, false, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			err := venue.CanCancel(c.status, c.start, c.start.Add(time.Hour), now, c.staff)
			if (err == nil) != c.allowed {
				t.Fatalf("allowed=%v, got err %v", c.allowed, err)
			}
		})
	}
}

func TestNormalizePhone(t *testing.T) {
	for in, want := range map[string]string{
		"0812-3456-7890":   "081234567890",
		"+62 812 3456 789": "08123456789",
		"6281234567890":    "081234567890",
	} {
		if got := NormalizePhone(in); got != want || !ValidPhone(got) {
			t.Errorf("NormalizePhone(%q) = %q, want %q (valid)", in, got, want)
		}
	}
	if ValidPhone(NormalizePhone("12345")) {
		t.Error("12345 should not be a valid phone number")
	}
}

func TestRegisterValidate(t *testing.T) {
	in := RegisterInput{Name: "  Rina  Wulandari ", Email: "Rina@Example.com ", Phone: "+62 812 3456 7890", Password: "password123"}
	in.Normalize()
	if err := in.Validate(); err != nil {
		t.Fatal(err)
	}
	if in.Name != "Rina Wulandari" || in.Email != "rina@example.com" || in.Phone != "081234567890" {
		t.Fatalf("normalize: %+v", in)
	}
	bad := RegisterInput{Name: "R", Email: "nope", Phone: "123", Password: "short"}
	bad.Normalize()
	err := bad.Validate()
	for _, f := range []string{"name", "email", "phone", "password"} {
		fieldErr(t, err, f)
	}
}

func TestCourtValidate(t *testing.T) {
	in := CourtInput{Name: "Futsal A", Sport: "Futsal", PriceHour: 150_000}
	in.Normalize()
	if err := in.Validate(); err != nil || in.PeakPrice != 150_000 || in.Sport != "futsal" {
		t.Fatalf("valid court: %+v %v", in, err)
	}
	bad := CourtInput{Name: "X", Sport: "golf", PriceHour: 100, PeakPrice: 50}
	bad.Normalize()
	err := bad.Validate()
	for _, f := range []string{"name", "sport", "peak_price_hour"} {
		fieldErr(t, err, f)
	}
}

func TestBookingInputOnlyStaffBookForOthers(t *testing.T) {
	in := BookingInput{CourtID: 1, CustomerName: "Budi"}
	in.Normalize()
	fieldErr(t, in.Validate(false), "customer_name")
	if err := in.Validate(true); err != nil {
		t.Fatalf("staff walk-in: %v", err)
	}
	fieldErr(t, BookingInput{CourtID: 1}.Validate(true), "customer_name")
}
