import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useMediaQuery, useVenue } from "../lib/hooks";
import { addDays, dayLong, hourLabel, hourRange, rupiah, rupiahShort, shortDay, sportLabel, todayISO, weekdayShort } from "../lib/format";
import type { CourtDay, Slot, Sport } from "../lib/types";
import { PageHeader } from "../components/Layout";
import { BookingActions, HoldCountdown, StatusBadge } from "../components/BookingBits";
import { Button, Card, EmptyState, ErrorState, Field, Input, Modal, PageLoader, Spinner, Textarea, cx } from "../components/ui";

type Selection = { court: number; start: number; hours: number };

const sports: (Sport | "")[] = ["", "futsal", "badminton", "basket", "ruang"];

/** Slots that make up a selection, or null if any of them is missing. */
function selectedSlots(court: CourtDay | undefined, sel: Selection | null) {
  if (!court || !sel) return null;
  const out: Slot[] = [];
  for (let h = sel.start; h < sel.start + sel.hours; h++) {
    const s = court.slots.find((x) => x.hour === h);
    if (!s) return null;
    out.push(s);
  }
  return out;
}

export default function SchedulePage() {
  const { user, isAdmin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { data: venue } = useVenue();
  const isDesktop = useMediaQuery("(min-width: 768px)");

  const today = venue?.today ?? todayISO();
  const date = params.get("tanggal") ?? today;
  const sport = (params.get("olahraga") ?? "") as Sport | "";
  const sel: Selection | null = params.get("lapangan")
    ? { court: Number(params.get("lapangan")), start: Number(params.get("jam")), hours: Math.max(1, Number(params.get("durasi") ?? 1)) }
    : null;

  const [dialogOpen, setDialogOpen] = useState(false);
  const [viewBooking, setViewBooking] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [toast, setToast] = useState("");

  const avail = useQuery({
    queryKey: ["availability", date, user?.id ?? 0],
    queryFn: () => api.availability(date),
    refetchInterval: 30_000, // others book too: keep the schedule fresh
    placeholderData: (prev) => (prev?.date === date ? prev : undefined),
  });

  const update = (next: Record<string, string | number | null>, replace = true) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v === null || v === "") p.delete(k);
      else p.set(k, String(v));
    }
    setParams(p, { replace });
  };
  const select = (s: Selection | null) => update(s ? { lapangan: s.court, jam: s.start, durasi: s.hours } : { lapangan: null, jam: null, durasi: null });

  const courts = useMemo(() => (avail.data?.courts ?? []).filter((c) => !sport || c.sport === sport), [avail.data, sport]);
  const selCourt = avail.data?.courts.find((c) => c.id === sel?.court);
  const slots = selectedSlots(selCourt, sel);
  const selectionOK = !!slots && slots.every((s) => s.status === "free");

  // Someone else took the slot (or the hour passed) while it was selected.
  useEffect(() => {
    if (sel && avail.data && avail.data.date === date && !selectionOK && !dialogOpen) {
      setNotice("Jam yang kamu pilih sudah tidak tersedia. Silakan pilih jam lain.");
      select(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [avail.data, selectionOK]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  const maxHours = venue?.max_hours ?? 4;

  function onSlot(court: CourtDay, slot: Slot) {
    setNotice("");
    if (slot.booking && (isAdmin || slot.status === "mine")) {
      if (isAdmin) setViewBooking(slot.booking.id);
      else navigate(`/booking/${slot.booking.id}`);
      return;
    }
    if (slot.status !== "free") return;
    const h = slot.hour;
    const isFree = (hour: number) => court.slots.find((s) => s.hour === hour)?.status === "free";
    if (!sel || sel.court !== court.id) return select({ court: court.id, start: h, hours: 1 });
    const end = sel.start + sel.hours;
    if (h === end && sel.hours < maxHours) return select({ ...sel, hours: sel.hours + 1 });
    if (h === sel.start - 1 && sel.hours < maxHours && isFree(h)) return select({ court: court.id, start: h, hours: sel.hours + 1 });
    if (h === end - 1 && sel.hours > 1) return select({ ...sel, hours: sel.hours - 1 });
    if (h === sel.start && sel.hours > 1) return select({ ...sel, start: h + 1, hours: sel.hours - 1 });
    if (h === sel.start && sel.hours === 1) return select(null);
    select({ court: court.id, start: h, hours: 1 });
  }

  function book() {
    if (!user) {
      navigate("/masuk", { state: { from: location.pathname + location.search } });
      return;
    }
    setDialogOpen(true);
  }

  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i));
  const lastDay = isAdmin ? undefined : (avail.data?.bookable_until ?? venue?.today);

  return (
    <div className={cx(sel && "pb-36 md:pb-28")}>
      <PageHeader
        title={isAdmin ? "Jadwal lapangan" : "Pesan lapangan"}
        subtitle={
          venue ? (
            <>
              {venue.name} · buka {hourLabel(venue.open_hour)}–{hourLabel(venue.close_hour)} · jam sibuk mulai {hourLabel(venue.peak_from_hour)} dan sepanjang akhir pekan
            </>
          ) : (
            " "
          )
        }
      />

      {/* Date picker: the next two weeks as chips, any other date with the input. */}
      <div className="mb-4 flex items-center gap-2">
        <div className="-mx-1 flex flex-1 gap-1.5 overflow-x-auto px-1 pb-1" role="group" aria-label="Pilih tanggal">
          {days.map((d) => {
            const active = d === date;
            return (
              <button
                key={d}
                type="button"
                aria-pressed={active}
                onClick={() => update({ tanggal: d === today ? null : d, lapangan: null, jam: null, durasi: null })}
                className={cx(
                  "flex w-14 shrink-0 flex-col items-center rounded-xl py-1.5 text-xs ring-1 transition-colors",
                  active ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200 hover:ring-slate-400",
                )}
              >
                <span>{d === today ? "Hari ini" : weekdayShort(d)}</span>
                <span className={cx("text-base font-semibold tabular-nums", active ? "text-white" : "text-slate-900")}>{Number(d.slice(8))}</span>
              </button>
            );
          })}
        </div>
        <label className="shrink-0">
          <span className="sr-only">Tanggal lain</span>
          <input
            type="date"
            value={date}
            min={today}
            max={lastDay}
            onChange={(e) => e.target.value && update({ tanggal: e.target.value === today ? null : e.target.value, lapangan: null, jam: null, durasi: null })}
            className="rounded-lg border-0 bg-white px-2.5 py-2 text-sm ring-1 ring-slate-300 focus:ring-2 focus:ring-brand-600"
          />
        </label>
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Jenis lapangan">
          {sports.map((s) => (
            <button
              key={s || "all"}
              type="button"
              aria-pressed={sport === s}
              onClick={() => update({ olahraga: s || null })}
              className={cx(
                "rounded-full px-3 py-1 text-sm font-medium ring-1",
                sport === s ? "bg-brand-700 text-white ring-brand-700" : "bg-white text-slate-700 ring-slate-200 hover:ring-slate-400",
              )}
            >
              {s ? sportLabel[s] : "Semua"}
            </button>
          ))}
        </div>
        <Legend admin={isAdmin} />
      </div>

      {notice && (
        <p role="status" className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
          {notice}
        </p>
      )}

      <h2 className="mb-2 flex items-center gap-2 text-sm font-medium text-slate-700">
        {dayLong(date)}
        {avail.isFetching && <Spinner className="size-3.5 text-slate-400" />}
      </h2>

      {avail.isLoading ? (
        <PageLoader />
      ) : avail.isError ? (
        <ErrorState message={(avail.error as Error).message} onRetry={() => avail.refetch()} />
      ) : courts.length === 0 ? (
        <Card>
          <EmptyState icon="court" title="Tidak ada lapangan" text="Belum ada lapangan aktif untuk jenis ini." />
        </Card>
      ) : isDesktop ? (
        <ScheduleGrid courts={courts} sel={sel} onSlot={onSlot} admin={isAdmin} />
      ) : (
        <ScheduleList courts={courts} sel={sel} onSlot={onSlot} admin={isAdmin} />
      )}

      {sel && slots && selCourt && selectionOK && (
        <SelectionBar
          court={selCourt}
          date={date}
          sel={sel}
          slots={slots}
          maxHours={maxHours}
          onHours={(h) => select({ ...sel, hours: h })}
          onClear={() => select(null)}
          onBook={book}
          signedIn={!!user}
        />
      )}

      {dialogOpen && sel && slots && selCourt && (
        <BookingDialog
          court={selCourt}
          date={date}
          sel={sel}
          slots={slots}
          admin={isAdmin}
          onClose={() => setDialogOpen(false)}
          onTaken={() => {
            setDialogOpen(false);
            select(null);
            setNotice("Jadwal itu baru saja dipesan orang lain. Silakan pilih jam lain.");
            void qc.invalidateQueries({ queryKey: ["availability"] });
          }}
          onBooked={(id, code) => {
            void qc.invalidateQueries({ queryKey: ["availability"] });
            void qc.invalidateQueries({ queryKey: ["bookings"] });
            if (isAdmin) {
              setDialogOpen(false);
              select(null);
              setToast(`Booking ${code} tersimpan dan sudah lunas.`);
              return;
            }
            // Leave the dialog open until the page changes. If it closed first, the
            // refreshed schedule (now showing these hours as "mine") would fail the
            // selection check above, and clearing the selection rewrites the URL,
            // which cancels this navigation.
            navigate(`/booking/${id}`, { state: { justBooked: true } });
          }}
        />
      )}

      {viewBooking !== null && <BookingQuickView id={viewBooking} onClose={() => setViewBooking(null)} />}

      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 top-16 z-40 flex justify-center px-4">
        {toast && <p className="pointer-events-auto rounded-lg bg-slate-900 px-4 py-2.5 text-sm text-white shadow-lg">{toast}</p>}
      </div>
    </div>
  );
}

// ---------- slot cell ----------

type CellKind = "free" | "selected" | "held" | "booked" | "mine" | "past";

function cellKind(slot: Slot, sel: Selection | null, court: number): CellKind {
  if (slot.status === "free" && sel && sel.court === court && slot.hour >= sel.start && slot.hour < sel.start + sel.hours) return "selected";
  return slot.status;
}

const cellStyle: Record<CellKind, string> = {
  free: "bg-white text-slate-700 ring-slate-200 hover:bg-brand-50 hover:ring-brand-500 cursor-pointer",
  selected: "bg-brand-600 text-white ring-brand-700 cursor-pointer",
  held: "stripes bg-amber-50 text-amber-900 ring-amber-200",
  booked: "bg-slate-200 text-slate-600 ring-slate-300",
  mine: "bg-brand-100 text-brand-900 ring-brand-500 cursor-pointer",
  past: "bg-slate-100/60 text-slate-400 ring-transparent",
};

function cellText(kind: CellKind, slot: Slot, admin: boolean) {
  switch (kind) {
    case "free":
      return rupiahShort(slot.price);
    case "selected":
      return "Dipilih";
    case "held":
      return admin && slot.booking ? slot.booking.customer_name : "Ditahan";
    case "booked":
      return admin && slot.booking ? slot.booking.customer_name : "Terisi";
    case "mine":
      return "Booking kamu";
    case "past":
      return "–";
  }
}

const kindLabel: Record<CellKind, string> = {
  free: "tersedia",
  selected: "dipilih",
  held: "ditahan, menunggu pembayaran",
  booked: "sudah dipesan",
  mine: "booking kamu",
  past: "sudah lewat",
};

/** Consecutive slots of the same booking are drawn as one block. */
function groupSlots(slots: Slot[]) {
  const out: { slot: Slot; span: number }[] = [];
  for (const s of slots) {
    const last = out[out.length - 1];
    if (last && s.booking && last.slot.booking?.id === s.booking.id) last.span++;
    else out.push({ slot: s, span: 1 });
  }
  return out;
}

type GridProps = { courts: CourtDay[]; sel: Selection | null; onSlot: (c: CourtDay, s: Slot) => void; admin: boolean };

function SlotButton({ court, slot, span, sel, onSlot, admin, className }: { court: CourtDay; slot: Slot; span: number; sel: Selection | null; onSlot: GridProps["onSlot"]; admin: boolean; className?: string }) {
  const kind = cellKind(slot, sel, court.id);
  const interactive = kind === "free" || kind === "selected" || kind === "mine" || (admin && !!slot.booking);
  const label = `${court.name}, ${hourRange(slot.hour, span)}, ${kindLabel[kind]}${kind === "free" || kind === "selected" ? `, ${rupiah(slot.price)}${slot.peak ? " (jam sibuk)" : ""}` : ""}${admin && slot.booking ? `, ${slot.booking.customer_name}` : ""}`;
  return (
    <button
      type="button"
      disabled={!interactive}
      aria-pressed={kind === "selected" || kind === "free" ? kind === "selected" : undefined}
      aria-label={label}
      title={label}
      onClick={() => onSlot(court, slot)}
      data-slot={`${court.id}-${slot.hour}`}
      data-status={kind}
      className={cx("flex h-full w-full items-center justify-center truncate rounded-md px-1 text-xs font-medium ring-1 ring-inset transition-colors", cellStyle[kind], className)}
    >
      <span className="truncate">{cellText(kind, slot, admin)}</span>
    </button>
  );
}

function ScheduleGrid({ courts, sel, onSlot, admin }: GridProps) {
  const hours = courts[0]!.slots;
  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        {/* Fixed layout: every hour column is equally wide, whatever names the cells hold. */}
        <table className="w-full min-w-[1040px] table-fixed border-separate border-spacing-1 text-sm">
          <caption className="sr-only">Jadwal lapangan per jam. Pilih jam yang tersedia untuk memesan.</caption>
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-10 w-40 bg-white px-3 py-2 text-left text-xs font-medium text-slate-500">
                Lapangan
              </th>
              {hours.map((s) => (
                <th key={s.hour} scope="col" className="px-0 py-1 text-center text-xs font-medium text-slate-500 tabular-nums">
                  {hourLabel(s.hour)}
                  <span className={cx("mx-auto mt-1 block h-0.5 w-6 rounded-full", s.peak ? "bg-amber-400" : "bg-transparent")} aria-hidden="true" />
                  {s.peak && <span className="sr-only"> jam sibuk</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {courts.map((c) => (
              <tr key={c.id}>
                <th scope="row" className="sticky left-0 z-10 bg-white px-3 py-1 text-left align-middle font-normal">
                  <span className="block font-medium text-slate-900">{c.name}</span>
                  <span className="block text-xs text-slate-500 tabular-nums">
                    {c.price_hour === c.peak_price_hour ? rupiahShort(c.price_hour) : `${rupiahShort(c.price_hour)}–${rupiahShort(c.peak_price_hour)}`}/jam
                  </span>
                </th>
                {groupSlots(c.slots).map(({ slot, span }) => (
                  <td key={slot.hour} colSpan={span} className="h-11 p-0">
                    <SlotButton court={c} slot={slot} span={span} sel={sel} onSlot={onSlot} admin={admin} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** Phone layout: pick a court, then a list of its hours. */
function ScheduleList({ courts, sel, onSlot, admin }: GridProps) {
  const [picked, setPicked] = useState<number | null>(null);
  const courtId = courts.some((c) => c.id === picked) ? picked : (sel && courts.some((c) => c.id === sel.court) ? sel.court : courts[0]!.id);
  const court = courts.find((c) => c.id === courtId)!;
  return (
    <div>
      <div className="-mx-4 mb-3 flex gap-1.5 overflow-x-auto px-4 pb-1" role="group" aria-label="Pilih lapangan">
        {courts.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={c.id === courtId}
            onClick={() => setPicked(c.id)}
            className={cx("shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium ring-1", c.id === courtId ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-700 ring-slate-200")}
          >
            {c.name}
          </button>
        ))}
      </div>
      <Card className="p-2">
        <p className="px-2 pt-1 pb-2 text-xs text-slate-500">{court.description}</p>
        <ul className="space-y-1.5">
          {groupSlots(court.slots).map(({ slot, span }) => (
            <li key={slot.hour} className="flex items-center gap-3">
              <span className="w-24 shrink-0 pl-2 text-sm text-slate-600 tabular-nums">
                {hourRange(slot.hour, span)}
                {slot.peak && <span className="ml-1 inline-block size-1.5 rounded-full bg-amber-400 align-middle" aria-hidden="true" />}
              </span>
              <div className={cx("flex-1", span > 1 ? "h-14" : "h-10")}>
                <SlotButton court={court} slot={slot} span={span} sel={sel} onSlot={onSlot} admin={admin} className="text-sm" />
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function Legend({ admin }: { admin: boolean }) {
  const items: [string, string][] = [
    ["bg-white ring-slate-300", "Tersedia"],
    ["bg-brand-600 ring-brand-700", "Dipilih"],
    ...(admin ? [] : ([["bg-brand-100 ring-brand-500", "Booking kamu"]] as [string, string][])),
    ["stripes bg-amber-50 ring-amber-300", admin ? "Belum bayar" : "Ditahan"],
    ["bg-slate-200 ring-slate-300", admin ? "Lunas" : "Terisi"],
  ];
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600" aria-label="Keterangan warna">
      {items.map(([cls, label]) => (
        <li key={label} className="flex items-center gap-1.5">
          <span className={cx("size-3.5 rounded ring-1 ring-inset", cls)} aria-hidden="true" />
          {label}
        </li>
      ))}
      <li className="flex items-center gap-1.5">
        <span className="h-0.5 w-4 rounded-full bg-amber-400" aria-hidden="true" />
        Jam sibuk
      </li>
    </ul>
  );
}

// ---------- selection & booking ----------

function priceSummary(slots: Slot[]) {
  const total = slots.reduce((s, x) => s + x.price, 0);
  const peak = slots.filter((s) => s.peak);
  const normal = slots.filter((s) => !s.peak);
  const parts = [];
  if (normal.length) parts.push(`${normal.length} jam × ${rupiah(normal[0]!.price)}`);
  if (peak.length) parts.push(`${peak.length} jam sibuk × ${rupiah(peak[0]!.price)}`);
  return { total, breakdown: parts.join(" + ") };
}

function SelectionBar({
  court,
  date,
  sel,
  slots,
  maxHours,
  onHours,
  onClear,
  onBook,
  signedIn,
}: {
  court: CourtDay;
  date: string;
  sel: Selection;
  slots: Slot[];
  maxHours: number;
  onHours: (h: number) => void;
  onClear: () => void;
  onBook: () => void;
  signedIn: boolean;
}) {
  const { total, breakdown } = priceSummary(slots);
  const next = court.slots.find((s) => s.hour === sel.start + sel.hours);
  const canGrow = sel.hours < maxHours && next?.status === "free";
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 shadow-[0_-4px_16px_rgb(0_0_0/0.06)] backdrop-blur" role="region" aria-label="Pilihan kamu">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3 sm:px-6">
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-slate-900">
            {court.name} · {weekdayShort(date)}, {shortDay(date)} · {hourRange(sel.start, sel.hours)}
          </p>
          <p className="truncate text-xs text-slate-500">{breakdown}</p>
        </div>
        <div className="flex items-center gap-2" role="group" aria-label="Durasi">
          <button type="button" onClick={() => onHours(sel.hours - 1)} disabled={sel.hours <= 1} aria-label="Kurangi satu jam" className="grid size-9 place-items-center rounded-lg ring-1 ring-slate-300 hover:bg-slate-50 disabled:opacity-40">
            −
          </button>
          <span className="w-14 text-center text-sm font-medium tabular-nums" aria-live="polite">
            {sel.hours} jam
          </span>
          <button
            type="button"
            onClick={() => onHours(sel.hours + 1)}
            disabled={!canGrow}
            aria-label="Tambah satu jam"
            title={!canGrow ? (sel.hours >= maxHours ? `Maksimal ${maxHours} jam` : "Jam berikutnya tidak tersedia") : undefined}
            className="grid size-9 place-items-center rounded-lg ring-1 ring-slate-300 hover:bg-slate-50 disabled:opacity-40"
          >
            +
          </button>
        </div>
        <div className="flex items-center gap-3">
          <p className="text-lg font-semibold text-slate-900 tabular-nums" data-testid="selection-total">
            {rupiah(total)}
          </p>
          <Button variant="ghost" onClick={onClear}>
            Batal
          </Button>
          <Button onClick={onBook} className="px-5">
            {signedIn ? "Pesan" : "Masuk untuk memesan"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function BookingDialog({
  court,
  date,
  sel,
  slots,
  admin,
  onClose,
  onTaken,
  onBooked,
}: {
  court: CourtDay;
  date: string;
  sel: Selection;
  slots: Slot[];
  admin: boolean;
  onClose: () => void;
  onTaken: () => void;
  onBooked: (id: number, code: string) => void;
}) {
  const { data: venue } = useVenue();
  const [note, setNote] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<{ msg: string; pending?: boolean } | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const qc = useQueryClient();
  const { total, breakdown } = priceSummary(slots);

  const m = useMutation({
    mutationFn: () =>
      api.createBooking({ court_id: court.id, date, start_hour: sel.start, hours: sel.hours, note: note.trim() || undefined, ...(admin ? { customer_name: name, customer_phone: phone } : {}) }),
    onSuccess: (b) => {
      qc.setQueryData(["booking", b.id], b); // the detail page opens without a spinner
      onBooked(b.id, b.code);
    },
    onError: (e) => {
      if (!(e instanceof ApiError)) return setError({ msg: "Gagal memesan. Coba lagi." });
      if (e.code === "slot_taken") return onTaken();
      if (e.code === "too_many_pending") return setError({ msg: e.message, pending: true });
      const { customer_name, customer_phone, note: n, ...rest } = e.fields;
      setFields({ customer_name, customer_phone, note: n } as Record<string, string>);
      if (customer_name) requestAnimationFrame(() => nameRef.current?.focus());
      const other = Object.values(rest)[0];
      setError(other || (!customer_name && !customer_phone && !n) ? { msg: other ?? e.message } : null);
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setFields({});
    m.mutate();
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={admin ? "Catat booking (walk-in / telepon)" : "Konfirmasi booking"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Kembali
          </Button>
          <Button type="submit" form="booking-form" loading={m.isPending}>
            {admin ? "Simpan, sudah dibayar" : `Pesan · ${rupiah(total)}`}
          </Button>
        </>
      }
    >
      <form id="booking-form" onSubmit={submit} className="space-y-4" noValidate>
        <dl className="divide-y divide-slate-100 rounded-xl bg-slate-50 px-4 text-sm ring-1 ring-slate-200">
          {[
            ["Lapangan", `${court.name} (${sportLabel[court.sport]})`],
            ["Tanggal", dayLong(date)],
            ["Jam", `${hourRange(sel.start, sel.hours)} · ${sel.hours} jam`],
            ["Rincian", breakdown],
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 py-2">
              <dt className="text-slate-500">{k}</dt>
              <dd className="text-right font-medium text-slate-900">{v}</dd>
            </div>
          ))}
          <div className="flex justify-between gap-4 py-2.5">
            <dt className="font-medium text-slate-900">Total</dt>
            <dd className="text-base font-semibold text-slate-900 tabular-nums">{rupiah(total)}</dd>
          </div>
        </dl>

        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200">
            {error.msg}{" "}
            {error.pending && (
              <Link to="/booking-saya" className="font-medium underline">
                Lihat booking saya
              </Link>
            )}
          </p>
        )}

        {admin && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nama pemesan" error={fields.customer_name}>
              {(p) => <Input {...p} ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} autoFocus />}
            </Field>
            <Field label="Nomor HP" optional error={fields.customer_phone}>
              {(p) => <Input {...p} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />}
            </Field>
          </div>
        )}
        <Field label="Catatan" optional error={fields.note}>
          {(p) => <Textarea {...p} rows={2} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder={admin ? "" : "Contoh: perlu sewa bola"} />}
        </Field>

        {!admin && venue && (
          <p className="rounded-lg bg-brand-50 px-3 py-2.5 text-sm text-brand-900">
            Jadwal ini akan ditahan untuk kamu selama {venue.hold_minutes} menit. Bayar di kasir {venue.name} dengan menyebutkan kode booking, lalu admin akan mengonfirmasi. Jika
            tidak dibayar, jadwal otomatis dilepas.
          </p>
        )}
      </form>
    </Modal>
  );
}

/** Admin: details of a booking clicked on the schedule, with its actions. */
function BookingQuickView({ id, onClose }: { id: number; onClose: () => void }) {
  const q = useQuery({ queryKey: ["booking", id], queryFn: () => api.booking(id) });
  const b = q.data;
  return (
    <Modal open onClose={onClose} title={b ? `Booking ${b.code}` : "Booking"}>
      {q.isLoading ? (
        <PageLoader />
      ) : q.isError || !b ? (
        <ErrorState message={(q.error as Error)?.message ?? "Tidak ditemukan"} />
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="font-semibold text-slate-900">{b.customer_name}</p>
              <p className="text-sm text-slate-600">
                {b.customer_phone || "Tanpa nomor HP"} · {b.walk_in ? "Walk-in / telepon" : "Pesan online"}
              </p>
            </div>
            <StatusBadge status={b.status} />
          </div>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-slate-500">Lapangan</dt>
              <dd className="font-medium">{b.court.name}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Total</dt>
              <dd className="font-medium tabular-nums">{rupiah(b.total)}</dd>
            </div>
          </dl>
          {b.status === "pending" && b.hold_expires_at && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
              <HoldCountdown until={b.hold_expires_at} />
            </p>
          )}
          {b.note && <p className="text-sm text-slate-700">Catatan: {b.note}</p>}
          <BookingActions booking={b} onDone={(nb) => nb.status === "cancelled" && onClose()} />
          <Link to={`/booking/${b.id}`} className="inline-block text-sm font-medium text-brand-700 hover:underline">
            Lihat detail lengkap
          </Link>
        </div>
      )}
    </Modal>
  );
}
