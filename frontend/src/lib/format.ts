import type { BookingStatus, Sport } from "./types";

// The venue's timezone. Times from the API are UTC; they are shown in venue
// time, the same timezone the API uses for slots and reports.
export const VENUE_TZ = "Asia/Jakarta";

const idr = new Intl.NumberFormat("id-ID");

/** 25000 -> "Rp 25.000" */
export const rupiah = (v: number) => `Rp ${idr.format(v)}`;

/** 25000 -> "25.000" */
export const number = (v: number) => idr.format(v);

/** Short money: 450000 -> "450rb", 1250000 -> "1,25jt". */
export function rupiahShort(v: number) {
  if (v >= 1_000_000) return `${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 }).format(v / 1_000_000)}jt`;
  if (v >= 1_000) return `${idr.format(Math.round(v / 1_000))}rb`;
  return idr.format(v);
}

/** Parses "25.000", "25000" or "Rp 25.000" into 25000. Empty or invalid -> 0. */
export function parseRupiah(s: string): number {
  const digits = s.replace(/[^0-9]/g, "");
  return digits ? Math.min(Number(digits), 1_000_000_000) : 0;
}

export const percent = (v: number) => `${Math.round(v * 100)}%`;

const dateTimeFmt = new Intl.DateTimeFormat("id-ID", { timeZone: VENUE_TZ, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const timeFmt = new Intl.DateTimeFormat("id-ID", { timeZone: VENUE_TZ, hour: "2-digit", minute: "2-digit" });
const isoFmt = new Intl.DateTimeFormat("en-CA", { timeZone: VENUE_TZ, year: "numeric", month: "2-digit", day: "2-digit" });

export const dateTime = (iso: string) => dateTimeFmt.format(new Date(iso));
export const time = (iso: string) => timeFmt.format(new Date(iso));

/** The venue-local date (YYYY-MM-DD) of a timestamp. */
export const isoDate = (iso: string | Date) => isoFmt.format(typeof iso === "string" ? new Date(iso) : iso);

/** Today's date at the venue as YYYY-MM-DD. */
export const todayISO = () => isoFmt.format(new Date());

/** YYYY-MM-DD plus n days (calendar arithmetic, no timezone involved). */
export function addDays(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const utcDay = (date: string) => new Date(`${date}T12:00:00Z`);

/** "2026-12-21" -> "21 Des" (or "Sen 21" when withWeekday). */
export function shortDay(date: string, withWeekday = false) {
  return new Intl.DateTimeFormat("id-ID", { timeZone: "UTC", day: "numeric", ...(withWeekday ? { weekday: "short" } : { month: "short" }) }).format(utcDay(date));
}

/** "Senin, 21 Desember" */
export const dayLong = (date: string) => new Intl.DateTimeFormat("id-ID", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(utcDay(date));

/** "Sen" */
export const weekdayShort = (date: string) => new Intl.DateTimeFormat("id-ID", { timeZone: "UTC", weekday: "short" }).format(utcDay(date));

/** 19 -> "19.00" */
export const hourLabel = (h: number) => `${String(h).padStart(2, "0")}.00`;

/** "19.00–21.00" */
export const hourRange = (start: number, hours: number) => `${hourLabel(start)}–${hourLabel(start + hours)}`;

/** A booking's time span in venue time: "Sel, 23 Des · 19.00–21.00". */
export function bookingWhen(b: { starts_at: string; ends_at: string }) {
  const d = isoDate(b.starts_at);
  return `${weekdayShort(d)}, ${shortDay(d)} · ${time(b.starts_at)}–${time(b.ends_at)}`;
}

/** Remaining time until an instant, as "42 menit" / "1 jam 5 menit". */
export function remaining(until: string, now = Date.now()) {
  const mins = Math.max(0, Math.ceil((new Date(until).getTime() - now) / 60_000));
  if (mins < 60) return `${mins} menit`;
  return `${Math.floor(mins / 60)} jam${mins % 60 ? ` ${mins % 60} menit` : ""}`;
}

export const sportLabel: Record<Sport, string> = { futsal: "Futsal", badminton: "Badminton", basket: "Basket", ruang: "Ruang" };

export const statusLabel: Record<BookingStatus, string> = {
  pending: "Menunggu pembayaran",
  confirmed: "Lunas",
  cancelled: "Dibatalkan",
  expired: "Kedaluwarsa",
};

export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}
