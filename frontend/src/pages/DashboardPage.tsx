import { useState } from "react";
import { Link } from "react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useVenue } from "../lib/hooks";
import { addDays, dayLong, number, percent, rupiah, shortDay, sportLabel, todayISO } from "../lib/format";
import { PageHeader } from "../components/Layout";
import { RevenueChart } from "../components/RevenueChart";
import { OccupancyHeatmap } from "../components/OccupancyHeatmap";
import { Card, CardHeader, ErrorState, PageLoader, cx } from "../components/ui";

const RANGES = [
  { days: 7, label: "7 hari" },
  { days: 30, label: "30 hari" },
  { days: 90, label: "90 hari" },
];

export default function DashboardPage() {
  const { user } = useAuth();
  const { data: venue } = useVenue();
  const [days, setDays] = useState(30);
  const to = venue?.today ?? todayISO();
  const from = addDays(to, -(days - 1));
  const prevTo = addDays(from, -1);
  const prevFrom = addDays(prevTo, -(days - 1));

  const cur = useQuery({ queryKey: ["summary", from, to], queryFn: () => api.summary(from, to), placeholderData: keepPreviousData });
  const prev = useQuery({ queryKey: ["summary", prevFrom, prevTo], queryFn: () => api.summary(prevFrom, prevTo), placeholderData: keepPreviousData });
  const today = useQuery({ queryKey: ["summary", to, to], queryFn: () => api.summary(to, to), refetchInterval: 60_000 });
  const s = cur.data;
  const p = prev.data;

  return (
    <div>
      <PageHeader
        title={`Halo, ${user?.name.split(" ")[0] ?? ""}`}
        subtitle={dayLong(to)}
        action={
          <div className="inline-flex rounded-lg bg-white p-1 ring-1 ring-slate-200" role="group" aria-label="Rentang waktu">
            {RANGES.map((r) => (
              <button
                key={r.days}
                type="button"
                aria-pressed={days === r.days}
                onClick={() => setDays(r.days)}
                className={cx("rounded-md px-3 py-1.5 text-sm font-medium", days === r.days ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100")}
              >
                {r.label}
              </button>
            ))}
          </div>
        }
      />

      {today.data && (
        <div className="mb-6 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl bg-brand-900 px-5 py-3.5 text-sm text-brand-100">
          <span className="font-medium text-white">Hari ini</span>
          <span>
            <strong className="text-white tabular-nums">{number(today.data.bookings)}</strong> booking lunas
          </span>
          <span>
            <strong className="text-white tabular-nums">{percent(today.data.occupancy)}</strong> jam terisi
          </span>
          <span>
            <strong className="text-white tabular-nums">{rupiah(today.data.revenue)}</strong>
          </span>
          {today.data.pending_count > 0 ? (
            <Link to="/admin/booking?status=pending" className="ml-auto rounded-lg bg-amber-300 px-3 py-1 font-medium text-amber-950 hover:bg-amber-200">
              {number(today.data.pending_count)} menunggu pembayaran
            </Link>
          ) : (
            <Link to="/" className="ml-auto font-medium text-white underline underline-offset-2">
              Buka jadwal
            </Link>
          )}
        </div>
      )}

      {cur.isPending ? (
        <PageLoader />
      ) : cur.isError ? (
        <ErrorState message={cur.error.message} onRetry={() => void cur.refetch()} />
      ) : (
        s && (
          <div className={cx("space-y-6 transition-opacity", cur.isPlaceholderData && "opacity-60")}>
            <section aria-label="Ringkasan" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <Stat label="Pendapatan" value={rupiah(s.revenue)} cur={s.revenue} prev={p?.revenue} days={days} note={`${percent(s.peak_share)} dari jam sibuk`} />
              <Stat label="Booking lunas" value={number(s.bookings)} cur={s.bookings} prev={p?.bookings} days={days} note={`${number(s.hours)} jam`} />
              <Stat label="Okupansi" value={percent(s.occupancy)} cur={s.occupancy} prev={p?.occupancy} days={days} note={`dari ${number(s.open_hours)} jam lapangan`} points />
              <Stat
                label="Batal & kedaluwarsa"
                value={number(s.cancelled + s.expired)}
                cur={s.cancelled + s.expired}
                prev={p ? p.cancelled + p.expired : undefined}
                days={days}
                lowerIsBetter
                note={`${number(s.cancelled)} batal · ${number(s.expired)} tidak dibayar`}
              />
            </section>

            <Card>
              <CardHeader title="Pendapatan harian" subtitle={`${shortDay(s.from)} – ${shortDay(s.to)} · booking lunas, menurut tanggal main`} />
              <div className="px-5 pt-3 pb-4">
                <RevenueChart days={s.days} />
              </div>
            </Card>

            <div className="grid gap-6 lg:grid-cols-5">
              <Card className="lg:col-span-3">
                <CardHeader title="Kapan lapangan ramai" subtitle="Okupansi semua lapangan per hari dan jam" />
                <div className="px-5 py-4">
                  <OccupancyHeatmap cells={s.heatmap} />
                </div>
              </Card>

              <Card className="lg:col-span-2">
                <CardHeader title="Okupansi per lapangan" subtitle="Jam terpakai dibanding jam buka" />
                <ul className="space-y-4 px-5 py-4">
                  {s.courts.map((c) => (
                    <li key={c.id}>
                      <div className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="truncate text-slate-700">
                          {c.name} <span className="text-xs text-slate-500">· {sportLabel[c.sport]}</span>
                        </span>
                        <span className="shrink-0 tabular-nums">
                          <span className="font-semibold text-slate-900">{percent(c.occupancy)}</span>
                          <span className="ml-2 text-xs text-slate-500">{rupiah(c.revenue)}</span>
                        </span>
                      </div>
                      <Meter value={c.occupancy} className="mt-1.5" />
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          </div>
        )
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  cur,
  prev,
  days,
  note,
  points,
  lowerIsBetter,
}: {
  label: string;
  value: string;
  cur: number;
  prev?: number;
  days: number;
  note?: string;
  points?: boolean; // a share: show the change in percentage points
  lowerIsBetter?: boolean;
}) {
  let delta: { text: string; up: boolean } | null = null;
  if (prev !== undefined && prev > 0) {
    const d = points ? Math.round((cur - prev) * 100) : Math.round(((cur - prev) / prev) * 100);
    delta = { text: `${d > 0 ? "+" : ""}${d}${points ? " poin" : "%"}`, up: d >= 0 };
  }
  const good = delta && (lowerIsBetter ? !delta.up : delta.up);
  return (
    <Card className="px-5 py-4">
      <p className="text-sm text-slate-600">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">{value}</p>
      <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
        {delta && (
          <span className={cx("inline-flex items-center gap-0.5 font-medium", good ? "text-emerald-700" : "text-red-700")}>
            <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={delta.up ? "M7 17 17 7M9 7h8v8" : "M7 7l10 10M17 9v8H9"} />
            </svg>
            <span className="sr-only">{delta.up ? "naik" : "turun"}</span>
            {delta.text}
          </span>
        )}
        {delta && <span>vs {days} hari sebelumnya</span>}
      </p>
      {note && <p className="mt-0.5 text-xs text-slate-500">{note}</p>}
    </Card>
  );
}

/** Thin single-hue meter for a 0-1 share. */
function Meter({ value, className }: { value: number; className?: string }) {
  const pct = Math.min(100, Math.max(value > 0 ? 2 : 0, value * 100));
  return (
    <div className={cx("h-2 w-full overflow-hidden rounded-full bg-brand-100", className)} aria-hidden="true">
      <div className="h-full rounded-full bg-brand-600" style={{ width: `${pct}%` }} />
    </div>
  );
}
