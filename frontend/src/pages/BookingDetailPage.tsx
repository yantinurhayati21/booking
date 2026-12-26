import { Link, useLocation, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useVenue } from "../lib/hooks";
import { bookingWhen, dateTime, isoDate, rupiah, sportLabel } from "../lib/format";
import { BookingActions, HoldCountdown, StatusBadge } from "../components/BookingBits";
import { Card, ErrorState, PageLoader } from "../components/ui";

export default function BookingDetailPage() {
  const { id } = useParams();
  const { isAdmin } = useAuth();
  const { data: venue } = useVenue();
  const justBooked = (useLocation().state as { justBooked?: boolean } | null)?.justBooked;
  const q = useQuery({
    queryKey: ["booking", Number(id)],
    queryFn: () => api.booking(Number(id)),
    // While waiting for payment, pick up the admin's confirmation without a reload.
    refetchInterval: (query) => (query.state.data?.status === "pending" ? 20_000 : false),
  });

  if (q.isLoading) return <PageLoader />;
  if (q.isError || !q.data)
    return (
      <div className="mx-auto max-w-xl">
        <ErrorState message={q.error && "status" in q.error && q.error.status === 404 ? "Booking tidak ditemukan." : (q.error as Error)?.message ?? "Gagal memuat"} />
      </div>
    );
  const b = q.data;

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <Link to={isAdmin ? "/admin/booking" : "/booking-saya"} className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900">
        <span aria-hidden="true">←</span> {isAdmin ? "Semua booking" : "Booking saya"}
      </Link>

      {justBooked && b.status === "pending" && (
        <div role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900 ring-1 ring-emerald-200">
          <p className="font-semibold">Booking berhasil dibuat.</p>
          <p className="mt-0.5">Selesaikan pembayaran sebelum batas waktu supaya jadwal tidak dilepas.</p>
        </div>
      )}

      <Card className="overflow-hidden">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4">
          <div>
            <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">Kode booking</p>
            <p className="font-mono text-2xl font-semibold tracking-wider text-slate-900" data-testid="booking-code">
              {b.code}
            </p>
          </div>
          <StatusBadge status={b.status} />
        </div>

        {b.status === "pending" && b.hold_expires_at && (
          <div className="border-b border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-900">
            <HoldCountdown until={b.hold_expires_at} />
            <p className="mt-1 text-amber-800">
              Bayar di kasir {venue?.name ?? "lapangan"} dengan menyebutkan kode di atas. Admin akan menandai booking ini lunas.
              {!isAdmin && <span className="block text-xs text-amber-700">Demo: masuk sebagai admin untuk mengonfirmasi pembayaran.</span>}
            </p>
          </div>
        )}

        <dl className="divide-y divide-slate-100 px-5 text-sm">
          {[
            ["Lapangan", `${b.court.name} · ${sportLabel[b.court.sport]}`],
            ["Waktu", bookingWhen(b)],
            ["Durasi", `${b.hours} jam`],
            ["Pemesan", `${b.customer_name}${b.customer_phone ? ` · ${b.customer_phone}` : ""}`],
            ...(b.note ? [["Catatan", b.note]] : []),
            ["Dipesan", `${dateTime(b.created_at)}${b.walk_in ? " · oleh admin" : ""}`],
            ...(b.paid_at ? [["Dibayar", dateTime(b.paid_at)]] : []),
            ...(b.cancelled_at ? [["Dibatalkan", `${dateTime(b.cancelled_at)} oleh ${b.cancelled_by === "admin" ? "admin" : "pemesan"}${b.cancel_reason ? `: ${b.cancel_reason}` : ""}`]] : []),
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-6 py-2.5">
              <dt className="shrink-0 text-slate-500">{k}</dt>
              <dd className="text-right text-slate-900">{v}</dd>
            </div>
          ))}
          <div className="flex justify-between gap-6 py-3">
            <dt className="font-medium text-slate-900">Total</dt>
            <dd className="text-lg font-semibold text-slate-900 tabular-nums">{rupiah(b.total)}</dd>
          </div>
        </dl>

        {b.status === "expired" && (
          <p className="border-t border-slate-100 px-5 py-3 text-sm text-slate-600">
            Batas pembayaran lewat sehingga jadwal dilepas.{" "}
            {!isAdmin && (
              <Link to={`/?tanggal=${isoDate(b.starts_at)}`} className="font-medium text-brand-700 hover:underline">
                Cek jadwal lagi
              </Link>
            )}
          </p>
        )}

        <div className="border-t border-slate-100 px-5 py-4 empty:hidden">
          <BookingActions booking={b} />
        </div>
      </Card>
    </div>
  );
}
