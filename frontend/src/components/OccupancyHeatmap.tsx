import { useState } from "react";
import type { Summary } from "../lib/types";
import { hourLabel, number, percent } from "../lib/format";
import { cx } from "./ui";

type Cell = Summary["heatmap"][number];

const WEEKDAYS = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];

// Sequential scale: one hue, light to dark. Zero is neutral gray, not the lightest blue.
const BINS = [
  { min: 0.8, color: "#1e3a8a", label: "≥80%" },
  { min: 0.6, color: "#1d4ed8", label: "60–79%" },
  { min: 0.4, color: "#3b82f6", label: "40–59%" },
  { min: 0.2, color: "#93c5fd", label: "20–39%" },
  { min: 0.0001, color: "#dbeafe", label: "1–19%" },
];
const ZERO = "#f1f5f9";

const colorFor = (v: number) => BINS.find((b) => v >= b.min)?.color ?? ZERO;

/** Share of court-hours booked, by weekday (rows) and hour (columns). */
export function OccupancyHeatmap({ cells }: { cells: Cell[] }) {
  const [table, setTable] = useState(false);
  const [active, setActive] = useState<Cell | null>(null);
  const hours = [...new Set(cells.map((c) => c.hour))].sort((a, b) => a - b);
  const at = (wd: number, h: number) => cells.find((c) => c.weekday === wd && c.hour === h);
  const busiest = cells.reduce<Cell | null>((b, c) => (!b || c.occupancy > b.occupancy ? c : b), null);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600" aria-label="Skala okupansi">
          <li className="flex items-center gap-1">
            <span className="size-3 rounded-sm ring-1 ring-slate-200 ring-inset" style={{ background: ZERO }} aria-hidden="true" />
            0%
          </li>
          {[...BINS].reverse().map((b) => (
            <li key={b.label} className="flex items-center gap-1">
              <span className="size-3 rounded-sm" style={{ background: b.color }} aria-hidden="true" />
              {b.label}
            </li>
          ))}
        </ul>
        <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium" role="group" aria-label="Tampilan">
          {(
            [
              ["Grafik", false],
              ["Tabel", true],
            ] as const
          ).map(([label, t]) => (
            <button
              key={label}
              type="button"
              aria-pressed={table === t}
              onClick={() => setTable(t)}
              className={cx("rounded-md px-2.5 py-1", table === t ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900")}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {table ? (
        <div className="overflow-x-auto">
          <table className="w-full text-xs tabular-nums">
            <caption className="sr-only">Okupansi per hari dan jam</caption>
            <thead className="text-slate-500">
              <tr>
                <th className="py-1.5 pr-2 text-left font-medium">Hari</th>
                {hours.map((h) => (
                  <th key={h} className="px-1 py-1.5 text-right font-medium">
                    {String(h).padStart(2, "0")}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {WEEKDAYS.map((d, i) => (
                <tr key={d}>
                  <th className="py-1.5 pr-2 text-left font-normal text-slate-700">{d}</th>
                  {hours.map((h) => (
                    <td key={h} className="px-1 py-1.5 text-right text-slate-900">
                      {percent(at(i + 1, h)?.occupancy ?? 0)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative overflow-x-auto" onMouseLeave={() => setActive(null)}>
          <div
            role="img"
            aria-label={`Peta okupansi per hari dan jam.${busiest ? ` Paling ramai ${WEEKDAYS[busiest.weekday - 1]} ${hourLabel(busiest.hour)}, ${percent(busiest.occupancy)}.` : ""} Pilih Tabel untuk angka lengkap.`}
            className="grid min-w-[560px] gap-[2px]"
            style={{ gridTemplateColumns: `3.5rem repeat(${hours.length}, minmax(0, 1fr))` }}
          >
            <span />
            {hours.map((h, i) => (
              <span key={h} className="pb-1 text-center text-[11px] text-slate-500 tabular-nums" aria-hidden="true">
                {i % 2 === 0 ? String(h).padStart(2, "0") : ""}
              </span>
            ))}
            {WEEKDAYS.map((d, wi) => (
              <div key={d} className="contents">
                <span className="flex items-center text-xs text-slate-600" aria-hidden="true">
                  {d.slice(0, 3)}
                </span>
                {hours.map((h) => {
                  const c = at(wi + 1, h);
                  const on = active?.weekday === wi + 1 && active.hour === h;
                  return (
                    <span
                      key={h}
                      onMouseEnter={() => c && setActive(c)}
                      className={cx("h-7 rounded-[3px]", on && "ring-2 ring-slate-900 ring-offset-1")}
                      style={{ background: colorFor(c?.occupancy ?? 0) }}
                    />
                  );
                })}
              </div>
            ))}
          </div>
          {active && (
            <div role="status" className="mt-3 text-xs text-slate-700">
              <strong className="font-semibold text-slate-900">
                {WEEKDAYS[active.weekday - 1]} {hourLabel(active.hour)}
              </strong>{" "}
              · okupansi {percent(active.occupancy)} · {number(active.hours)} jam terpakai
            </div>
          )}
          {!active && <p className="mt-3 text-xs text-slate-500">Arahkan kursor ke kotak untuk melihat angkanya.</p>}
        </div>
      )}
    </div>
  );
}
