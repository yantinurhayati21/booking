import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api, type BookingFilters } from "../lib/api";
import { useVenue } from "../lib/hooks";
import { addDays, bookingWhen, rupiah, statusLabel, todayISO } from "../lib/format";
import type { BookingStatus } from "../lib/types";
import { PageHeader } from "../components/Layout";
import { StatusBadge } from "../components/BookingBits";
import { Card, EmptyState, ErrorState, Input, PageLoader, Pagination, Select, Spinner, cx } from "../components/ui";

const ranges = [
  { key: "", label: "Semua tanggal" },
  { key: "today", label: "Hari ini" },
  { key: "next7", label: "7 hari ke depan" },
  { key: "last7", label: "7 hari terakhir" },
  { key: "last30", label: "30 hari terakhir" },
] as const;

function rangeDates(key: string, today: string): { from?: string; to?: string } {
  switch (key) {
    case "today":
      return { from: today, to: today };
    case "next7":
      return { from: today, to: addDays(today, 6) };
    case "last7":
      return { from: addDays(today, -6), to: today };
    case "last30":
      return { from: addDays(today, -29), to: today };
  }
  return {};
}

export default function BookingsPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { data: venue } = useVenue();
  const today = venue?.today ?? todayISO();
  const courts = useQuery({ queryKey: ["courts", "all"], queryFn: () => api.courts(true) });

  const status = (params.get("status") ?? "") as BookingFilters["status"];
  const range = params.get("rentang") ?? "";
  const court = params.get("lapangan") ?? "";
  const page = Number(params.get("page") ?? 1);
  const qParam = params.get("q") ?? "";
  const [search, setSearch] = useState(qParam);

  const set = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    p.delete("page");
    setParams(p, { replace: true });
  };

  // Search as you type, after a short pause.
  useEffect(() => {
    if (search === qParam) return;
    const t = setTimeout(() => set("q", search.trim()), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const filters: BookingFilters = { status, q: qParam, court_id: court ? Number(court) : undefined, page, page_size: 20, ...rangeDates(range, today) };
  const q = useQuery({ queryKey: ["bookings", "admin", filters], queryFn: () => api.bookings(filters), placeholderData: keepPreviousData });
  const filtered = !!(status || range || court || qParam);

  return (
    <div>
      <PageHeader title="Booking" subtitle="Semua booking online dan walk-in. Klik baris untuk konfirmasi pembayaran atau membatalkan." />

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3">
          <label className="min-w-56 flex-1">
            <span className="sr-only">Cari</span>
            <Input type="search" placeholder="Cari kode, nama, atau nomor HP" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <label>
            <span className="sr-only">Status</span>
            <Select value={status} onChange={(e) => set("status", e.target.value)} className="py-1.5 sm:w-48">
              <option value="">Semua status</option>
              <option value="active">Aktif (belum bayar + lunas)</option>
              {(["pending", "confirmed", "cancelled", "expired"] as BookingStatus[]).map((s) => (
                <option key={s} value={s}>
                  {statusLabel[s]}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <span className="sr-only">Tanggal</span>
            <Select value={range} onChange={(e) => set("rentang", e.target.value)} className="py-1.5 sm:w-44">
              {ranges.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.label}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <span className="sr-only">Lapangan</span>
            <Select value={court} onChange={(e) => set("lapangan", e.target.value)} className="py-1.5 sm:w-44">
              <option value="">Semua lapangan</option>
              {courts.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </label>
          {filtered && (
            <button
              onClick={() => {
                setSearch("");
                setParams({}, { replace: true });
              }}
              className="px-2 text-sm font-medium text-slate-600 hover:text-slate-900"
            >
              Reset
            </button>
          )}
          {q.isFetching && !q.isLoading && <Spinner className="size-4 text-slate-400" />}
        </div>

        {q.isLoading ? (
          <PageLoader />
        ) : q.isError ? (
          <div className="p-4">
            <ErrorState message={(q.error as Error).message} onRetry={() => q.refetch()} />
          </div>
        ) : q.data!.items.length === 0 ? (
          <EmptyState title="Tidak ada booking" text={filtered ? "Coba ubah filter atau kata kunci." : "Booking akan muncul di sini."} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Kode</th>
                  <th className="px-4 py-2.5 font-medium">Pemesan</th>
                  <th className="px-4 py-2.5 font-medium">Lapangan & waktu</th>
                  <th className="px-4 py-2.5 text-right font-medium">Total</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {q.data!.items.map((b) => (
                  <tr key={b.id} onClick={() => navigate(`/booking/${b.id}`)} className={cx("cursor-pointer hover:bg-slate-50", b.status === "pending" && "bg-amber-50/40")}>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Link to={`/booking/${b.id}`} className="font-mono font-medium text-slate-900 hover:underline" onClick={(e) => e.stopPropagation()}>
                        {b.code}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <span className="block font-medium text-slate-900">{b.customer_name}</span>
                      <span className="block text-xs text-slate-500">{b.walk_in ? "Walk-in / telepon" : b.customer_phone}</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="block text-slate-900">{b.court.name}</span>
                      <span className="block text-xs whitespace-nowrap text-slate-500">{bookingWhen(b)}</span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">{rupiah(b.total)}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={b.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {q.data && (
          <Pagination
            page={page}
            pageSize={20}
            total={q.data.total}
            onPage={(p) => {
              const next = new URLSearchParams(params);
              next.set("page", String(p));
              setParams(next);
            }}
          />
        )}
      </Card>
    </div>
  );
}
