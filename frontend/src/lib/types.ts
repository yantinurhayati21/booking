export type Role = "customer" | "admin";
export type Sport = "futsal" | "badminton" | "basket" | "ruang";
export type BookingStatus = "pending" | "confirmed" | "cancelled" | "expired";
export type SlotStatus = "free" | "booked" | "held" | "mine" | "past";

export interface User {
  id: number;
  name: string;
  email: string;
  phone: string;
  role: Role;
  created_at: string;
}

export interface AuthResponse {
  token: string;
  expires_at: string;
  user: User;
}

export interface Venue {
  name: string;
  timezone: string;
  open_hour: number;
  close_hour: number;
  peak_from_hour: number;
  hold_minutes: number;
  days_ahead: number;
  cancel_before_hours: number;
  max_hours: number;
  max_pending: number;
  today: string;
  now: string;
}

export interface Court {
  id: number;
  name: string;
  sport: Sport;
  description: string;
  price_hour: number;
  peak_price_hour: number;
  active: boolean;
  sort_order: number;
  created_at: string;
}

export interface CourtInput {
  name: string;
  sport: Sport | "";
  description: string;
  price_hour: number;
  peak_price_hour: number;
  active: boolean;
  sort_order: number;
}

export interface SlotBooking {
  id: number;
  code: string;
  customer_name: string;
  customer_phone: string;
  status: BookingStatus;
  hold_expires_at: string | null;
  starts_at: string;
  hours: number;
}

export interface Slot {
  hour: number;
  start: string;
  status: SlotStatus;
  price: number;
  peak: boolean;
  booking?: SlotBooking;
}

export interface CourtDay extends Court {
  slots: Slot[];
}

export interface Availability {
  date: string;
  bookable_until: string;
  courts: CourtDay[];
}

export interface Booking {
  id: number;
  code: string;
  court: { id: number; name: string; sport: Sport };
  user_id: number | null;
  customer_name: string;
  customer_phone: string;
  walk_in: boolean;
  starts_at: string;
  ends_at: string;
  hours: number;
  total: number;
  status: BookingStatus;
  hold_expires_at: string | null;
  paid_at: string | null;
  cancel_reason: string | null;
  cancelled_at: string | null;
  cancelled_by: "customer" | "admin" | null;
  note: string;
  created_at: string;
}

export interface BookingInput {
  court_id: number;
  date: string;
  start_hour: number;
  hours: number;
  note?: string;
  customer_name?: string;
  customer_phone?: string;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export interface Summary {
  from: string;
  to: string;
  revenue: number;
  bookings: number;
  hours: number;
  occupancy: number;
  cancelled: number;
  expired: number;
  peak_share: number;
  open_hours: number;
  pending_count: number;
  days: { date: string; revenue: number; bookings: number; hours: number }[];
  courts: { id: number; name: string; sport: Sport; bookings: number; hours: number; revenue: number; occupancy: number }[];
  heatmap: { weekday: number; hour: number; hours: number; occupancy: number }[];
}
