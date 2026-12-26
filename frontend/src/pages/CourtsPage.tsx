import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "../lib/api";
import { rupiah, sportLabel } from "../lib/format";
import type { Court, CourtInput, Sport } from "../lib/types";
import { PageHeader } from "../components/Layout";
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, Modal, MoneyInput, PageLoader, Select, Textarea } from "../components/ui";

const empty: CourtInput = { name: "", sport: "", description: "", price_hour: 0, peak_price_hour: 0, active: true, sort_order: 0 };

export default function CourtsPage() {
  const q = useQuery({ queryKey: ["courts", "all"], queryFn: () => api.courts(true) });
  const [editing, setEditing] = useState<Court | "new" | null>(null);

  return (
    <div>
      <PageHeader
        title="Lapangan"
        subtitle="Harga baru hanya berlaku untuk booking berikutnya. Booking yang sudah ada tetap memakai harga saat dipesan."
        action={<Button onClick={() => setEditing("new")}>Tambah lapangan</Button>}
      />
      <Card className="overflow-hidden">
        {q.isLoading ? (
          <PageLoader />
        ) : q.isError ? (
          <div className="p-4">
            <ErrorState message={(q.error as Error).message} onRetry={() => q.refetch()} />
          </div>
        ) : q.data!.length === 0 ? (
          <EmptyState icon="court" title="Belum ada lapangan" action={<Button onClick={() => setEditing("new")}>Tambah lapangan</Button>} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Lapangan</th>
                  <th className="px-4 py-2.5 font-medium">Jenis</th>
                  <th className="px-4 py-2.5 text-right font-medium">Harga normal</th>
                  <th className="px-4 py-2.5 text-right font-medium">Jam sibuk</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5">
                    <span className="sr-only">Aksi</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {q.data!.map((c) => (
                  <tr key={c.id} className={c.active ? "" : "text-slate-500"}>
                    <td className="px-4 py-3">
                      <span className="block font-medium text-slate-900">{c.name}</span>
                      <span className="block max-w-md truncate text-xs text-slate-500">{c.description}</span>
                    </td>
                    <td className="px-4 py-3">{sportLabel[c.sport]}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{rupiah(c.price_hour)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{rupiah(c.peak_price_hour)}</td>
                    <td className="px-4 py-3">{c.active ? <Badge tone="green">Aktif</Badge> : <Badge>Nonaktif</Badge>}</td>
                    <td className="px-4 py-3 text-right">
                      <Button variant="ghost" onClick={() => setEditing(c)} aria-label={`Ubah ${c.name}`}>
                        Ubah
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {editing && <CourtForm court={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function CourtForm({ court, onClose }: { court: Court | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<CourtInput>(court ? { ...court } : empty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const formRef = useRef<HTMLFormElement>(null);
  // Bumped on each rejected save; focus moves only after the errors are rendered.
  const [failed, setFailed] = useState(0);
  useEffect(() => {
    if (failed) formRef.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [failed]);

  const set = <K extends keyof CourtInput>(k: K, v: CourtInput[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (errors[k]) setErrors(({ [k]: _, ...rest }) => rest);
  };

  const m = useMutation({
    mutationFn: () => (court ? api.updateCourt(court.id, form) : api.createCourt(form)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["courts"] });
      void qc.invalidateQueries({ queryKey: ["availability"] });
      onClose();
    },
    onError: (e) => {
      if (e instanceof ApiError && Object.keys(e.fields).length) {
        setErrors(e.fields);
        setFailed((n) => n + 1);
      } else setErrors({ _: e instanceof ApiError ? e.message : "Gagal menyimpan" });
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    m.mutate();
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={court ? `Ubah ${court.name}` : "Tambah lapangan"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form="court-form" loading={m.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <form id="court-form" ref={formRef} onSubmit={submit} className="space-y-4" noValidate>
        {errors._ && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200">
            {errors._}
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nama" error={errors.name}>{(p) => <Input {...p} value={form.name} onChange={(e) => set("name", e.target.value)} />}</Field>
          <Field label="Jenis" error={errors.sport}>
            {(p) => (
              <Select {...p} value={form.sport} onChange={(e) => set("sport", e.target.value as Sport)}>
                <option value="">Pilih jenis</option>
                {(Object.keys(sportLabel) as Sport[]).map((s) => (
                  <option key={s} value={s}>
                    {sportLabel[s]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Harga per jam" error={errors.price_hour}>{(p) => <MoneyInput {...p} value={form.price_hour} onChange={(v) => set("price_hour", v)} />}</Field>
          <Field label="Harga jam sibuk" error={errors.peak_price_hour} hint="Hari kerja mulai 17.00 dan akhir pekan. Kosongkan jika sama.">
            {(p) => <MoneyInput {...p} value={form.peak_price_hour} onChange={(v) => set("peak_price_hour", v)} />}
          </Field>
        </div>
        <Field label="Deskripsi" optional error={errors.description}>
          {(p) => <Textarea {...p} rows={2} maxLength={300} value={form.description} onChange={(e) => set("description", e.target.value)} />}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Urutan tampil" hint="Angka kecil tampil lebih dulu">
            {(p) => <Input {...p} type="number" min={0} value={form.sort_order} onChange={(e) => set("sort_order", Number(e.target.value))} />}
          </Field>
          <label className="flex items-center gap-2.5 self-center pt-5 text-sm text-slate-700">
            <input type="checkbox" checked={form.active} onChange={(e) => set("active", e.target.checked)} className="size-4 rounded accent-brand-700" />
            Aktif dan bisa dipesan
          </label>
        </div>
      </form>
    </Modal>
  );
}
