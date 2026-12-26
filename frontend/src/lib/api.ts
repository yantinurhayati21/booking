import type { Availability, AuthResponse, Booking, BookingInput, BookingStatus, Court, CourtInput, Page, Summary, User, Venue } from "./types";

const BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");
const TOKEN_KEY = "sewalapang.token";

/** Error thrown for any failed request. `fields` has per-field messages. */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

let token: string | null = localStorage.getItem(TOKEN_KEY);
let onUnauthorized: (() => void) | null = null;

export function setToken(t: string | null) {
  token = t;
  if (t) localStorage.setItem(TOKEN_KEY, t);
  else localStorage.removeItem(TOKEN_KEY);
}

export const hasToken = () => token !== null;

/** Called when the API rejects our token, so the app can sign the user out. */
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "network", "Tidak bisa terhubung ke server. Periksa koneksi lalu coba lagi.");
  }

  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = data?.error;
    if (res.status === 401 && token) onUnauthorized?.();
    throw new ApiError(res.status, e?.code ?? "error", e?.message ?? res.statusText, e?.fields ?? {});
  }
  return data as T;
}

function query(params: object): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "" && v !== false) qs.set(k, v === true ? "1" : String(v));
  }
  const s = qs.toString();
  return s ? `?${s}` : "";
}

export interface BookingFilters {
  status?: BookingStatus | "active" | "";
  court_id?: number;
  from?: string;
  to?: string;
  when?: "upcoming" | "past" | "";
  q?: string;
  page?: number;
  page_size?: number;
}

export const api = {
  login: (email: string, password: string) => request<AuthResponse>("POST", "/api/auth/login", { email, password }),
  register: (u: { name: string; email: string; phone: string; password: string }) => request<AuthResponse>("POST", "/api/auth/register", u),
  me: () => request<User>("GET", "/api/auth/me"),

  venue: () => request<Venue>("GET", "/api/venue"),
  courts: (all = false) => request<Court[]>("GET", `/api/courts${query({ all })}`),
  createCourt: (c: CourtInput) => request<Court>("POST", "/api/courts", c),
  updateCourt: (id: number, c: CourtInput) => request<Court>("PUT", `/api/courts/${id}`, c),
  availability: (date: string) => request<Availability>("GET", `/api/availability${query({ date })}`),

  createBooking: (b: BookingInput) => request<Booking>("POST", "/api/bookings", b),
  bookings: (f: BookingFilters = {}) => request<Page<Booking>>("GET", `/api/bookings${query(f)}`),
  booking: (id: number) => request<Booking>("GET", `/api/bookings/${id}`),
  cancelBooking: (id: number, reason: string) => request<Booking>("POST", `/api/bookings/${id}/cancel`, { reason }),
  confirmBooking: (id: number) => request<Booking>("POST", `/api/bookings/${id}/confirm`),

  summary: (from: string, to: string) => request<Summary>("GET", `/api/reports/summary${query({ from, to })}`),
};
