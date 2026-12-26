import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { bookingWhen, rupiah, sportLabel } from "../lib/format";
import type { Booking } from "../lib/types";
import { PageHeader } from "../components/Layout";
import { HoldCountdown, StatusBadge } from "../components/BookingBits";
import { Card, EmptyState, ErrorState, PageLoader, Pagination, cx } from "../components/ui";

export default function MyBookingsPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "riwayat" ? "past" : "upcoming";
  const page = Number(params.get("page") ?? 1);
  const q = useQuery({
    queryKey: ["bookings", "mine", tab, page],
    queryFn: () => api.bookings({ when: tab, page, page_size: 10 }),
  });

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Booking saya"
        action={
          <Link to="/" className="rounded-lg bg-brand-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-800">
            Pesan lapangan
          </Link>
        }
      />
      <div className="mb-4 flex gap-1 border-b border-slate-200" role="tablist">
        {(
          [
            ["upcoming", "Akan datang"],
            ["past", "Riwayat"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => setParams(key === "past" ? { tab: "riwayat" } : {})}
            className={cx("-mb-px border-b-2 px-3 py-2 text-sm font-medium", tab === key ? "border-brand-700 text-brand-800" : "border-transparent text-slate-600 hover:text-slate-900")}
          >
            {label}
          </button>
        ))}
      </div>

      {q.isLoading ? (
        <PageLoader />
      ) : q.isError ? (
        <ErrorState message={(q.error as Error).message} onRetry={() => q.refetch()} />
      ) : q.data!.items.length === 0 ? (
        <Card>
          <EmptyState
            icon="calendar"
            title={tab === "upcoming" ? "Belum ada booking" : "Belum ada riwayat"}
            text={tab === "upcoming" ? "Pilih lapangan dan jam yang kosong di halaman jadwal." : "Booking yang sudah lewat akan muncul di sini."}
            action={
              tab === "upcoming" && (
                <Link to="/" className="text-sm font-medium text-brand-700 hover:underline">
                  Lihat jadwal
                </Link>
              )
            }
          />
        </Card>
      ) : (
        <>
          <ul className="space-y-3">
            {q.data!.items.map((b) => (
              <BookingCard key={b.id} b={b} />
            ))}
          </ul>
          <Card className="mt-3 empty:hidden">
            <Pagination page={page} pageSize={10} total={q.data!.total} onPage={(p) => setParams({ ...(tab === "past" ? { tab: "riwayat" } : {}), page: String(p) })} />
          </Card>
        </>
      )}
    </div>
  );
}

function BookingCard({ b }: { b: Booking }) {
  return (
    <li>
      <Link to={`/booking/${b.id}`} className="block rounded-xl bg-white p-4 ring-1 ring-slate-200 transition-shadow hover:shadow-md hover:ring-slate-300">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-semibold text-slate-900">
              {b.court.name} <span className="font-normal text-slate-500">· {sportLabel[b.court.sport]}</span>
            </p>
            <p className="mt-0.5 text-sm text-slate-700">{bookingWhen(b)}</p>
          </div>
          <StatusBadge status={b.status} />
        </div>
        <div className="mt-3 flex items-center justify-between gap-3 text-sm">
          <span className="font-mono text-slate-500">{b.code}</span>
          <span className="font-semibold text-slate-900 tabular-nums">{rupiah(b.total)}</span>
        </div>
        {b.status === "pending" && b.hold_expires_at && (
          <p className="mt-3 rounded-lg bg-amber-50 px-3 py-1.5 text-sm text-amber-900">
            <HoldCountdown until={b.hold_expires_at} />
          </p>
        )}
      </Link>
    </li>
  );
}
