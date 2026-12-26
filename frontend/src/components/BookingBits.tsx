import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useNow, useVenue } from "../lib/hooks";
import { remaining, statusLabel, time } from "../lib/format";
import type { Booking, BookingStatus } from "../lib/types";
import { Badge, Button, Field, Modal, Textarea } from "./ui";

const tone: Record<BookingStatus, "amber" | "green" | "neutral" | "red"> = { pending: "amber", confirmed: "green", cancelled: "neutral", expired: "red" };

export function StatusBadge({ status }: { status: BookingStatus }) {
  return <Badge tone={tone[status]}>{statusLabel[status]}</Badge>;
}

/** "Bayar sebelum 14.32 · sisa 42 menit" for a booking waiting for payment. */
export function HoldCountdown({ until }: { until: string }) {
  const now = useNow(15_000);
  const left = new Date(until).getTime() - now;
  if (left <= 0) return <span className="text-red-700">Batas bayar sudah lewat</span>;
  return (
    <span>
      Bayar sebelum <strong className="font-semibold">{time(until)}</strong> · sisa {remaining(until, now)}
    </span>
  );
}

/**
 * Why a booking can or cannot be cancelled by the signed-in user. Mirrors the
 * API's rules so the button is hidden instead of failing; the API still decides.
 */
export function useCancelRule(b: Booking | undefined) {
  const { isAdmin } = useAuth();
  const { data: venue } = useVenue();
  const now = useNow(60_000);
  if (!b || b.status === "cancelled" || b.status === "expired") return { can: false, why: "" };
  const start = new Date(b.starts_at).getTime();
  const end = new Date(b.ends_at).getTime();
  if (isAdmin) return end > now ? { can: true, why: "" } : { can: false, why: "Booking sudah selesai." };
  if (start <= now) return { can: false, why: "Booking sudah dimulai." };
  const hours = venue?.cancel_before_hours ?? 24;
  if (b.status === "confirmed" && start - now < hours * 3_600_000)
    return { can: false, why: `Booking yang sudah dibayar hanya bisa dibatalkan paling lambat ${hours} jam sebelum mulai. Hubungi admin untuk perubahan.` };
  return { can: true, why: "" };
}

/** Confirm-payment (admin) and cancel buttons with their dialogs. */
export function BookingActions({ booking, onDone }: { booking: Booking; onDone?: (b: Booking) => void }) {
  const { isAdmin } = useAuth();
  const qc = useQueryClient();
  const rule = useCancelRule(booking);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");

  const done = (b: Booking) => {
    qc.setQueryData(["booking", b.id], b);
    void qc.invalidateQueries({ queryKey: ["availability"] });
    void qc.invalidateQueries({ queryKey: ["bookings"] });
    void qc.invalidateQueries({ queryKey: ["summary"] });
    onDone?.(b);
  };
  const confirm = useMutation({ mutationFn: () => api.confirmBooking(booking.id), onSuccess: done, onError: (e) => setError(e instanceof ApiError ? Object.values(e.fields)[0] ?? e.message : "Gagal") });
  const cancel = useMutation({
    mutationFn: () => api.cancelBooking(booking.id, reason.trim()),
    onSuccess: (b) => {
      setCancelOpen(false);
      done(b);
    },
    onError: (e) => setError(e instanceof ApiError ? e.fields.reason ?? e.fields.status ?? e.message : "Gagal"),
  });

  const canConfirm = isAdmin && booking.status === "pending";
  if (!canConfirm && !rule.can) return rule.why ? <p className="text-sm text-slate-600">{rule.why}</p> : null;

  return (
    <div className="space-y-3">
      {error && !cancelOpen && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {canConfirm && (
          <Button loading={confirm.isPending} onClick={() => (setError(""), confirm.mutate())}>
            Konfirmasi pembayaran
          </Button>
        )}
        {rule.can && (
          <Button variant="secondary" className="text-red-700" onClick={() => (setError(""), setReason(""), setCancelOpen(true))}>
            Batalkan booking
          </Button>
        )}
      </div>
      {!rule.can && rule.why && <p className="text-sm text-slate-600">{rule.why}</p>}

      <Modal
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title="Batalkan booking?"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelOpen(false)}>
              Kembali
            </Button>
            <Button variant="danger" loading={cancel.isPending} onClick={() => cancel.mutate()}>
              Ya, batalkan
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-700">
            Booking <strong>{booking.code}</strong> akan dibatalkan dan jadwalnya bisa dipesan orang lain.
            {booking.status === "confirmed" && !isAdmin && " Pengembalian dana diurus oleh admin di lokasi."}
          </p>
          <Field label="Alasan" optional={!isAdmin} error={error || undefined} hint={isAdmin ? "Akan dilihat oleh pemesan" : undefined}>
            {(p) => <Textarea {...p} rows={2} value={reason} maxLength={200} onChange={(e) => (setReason(e.target.value), setError(""))} />}
          </Field>
        </div>
      </Modal>
    </div>
  );
}
