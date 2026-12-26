import { useEffect, useRef, useState } from "react";
import type { Summary } from "../lib/types";
import { dayLong, number, rupiah, rupiahShort, shortDay } from "../lib/format";
import { cx } from "./ui";

type Day = Summary["days"][number];

const H = 220;
const PAD = { top: 12, right: 8, bottom: 28, left: 52 };

/** Round axis maximum and step: 0 / 200rb / 400rb / 600rb. */
function niceScale(max: number) {
  if (max <= 0) return { top: 100_000, step: 25_000 };
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  return { top: Math.ceil(max / step) * step, step };
}

/** Column chart of daily revenue (confirmed bookings, by play date): one series, so no legend. Hover or focus a day for details. */
export function RevenueChart({ days }: { days: Day[] }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.round(e!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [table]);

  const { top, step } = niceScale(Math.max(...days.map((d) => d.revenue), 0));
  const plotW = width - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const band = plotW / Math.max(1, days.length);
  const barW = Math.max(4, Math.min(24, band * 0.6));
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const labelEvery = days.length > 16 ? Math.ceil(days.length / 8) : 1;
  const best = days.reduce((b, d, i) => (d.revenue > (days[b]?.revenue ?? -1) ? i : b), 0);
  const a = active !== null ? days[active] : undefined;

  return (
    <div>
      <div className="mb-3 flex justify-end">
        <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium" role="group" aria-label="Tampilan">
          {[
            ["Grafik", false],
            ["Tabel", true],
          ].map(([label, t]) => (
            <button
              key={String(label)}
              type="button"
              aria-pressed={table === t}
              onClick={() => setTable(t as boolean)}
              className={cx("rounded-md px-2.5 py-1", table === t ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900")}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {table ? (
        <div className="max-h-[260px] overflow-y-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Pendapatan harian</caption>
            <thead className="sticky top-0 bg-white text-left text-xs text-slate-500">
              <tr>
                <th className="py-2 font-medium">Tanggal</th>
                <th className="py-2 text-right font-medium">Pendapatan</th>
                <th className="py-2 text-right font-medium">Booking</th>
                <th className="py-2 text-right font-medium">Jam terpakai</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {days.map((d) => (
                <tr key={d.date}>
                  <td className="py-1.5">{dayLong(d.date)}</td>
                  <td className="py-1.5 text-right">{rupiah(d.revenue)}</td>
                  <td className="py-1.5 text-right">{number(d.bookings)}</td>
                  <td className="py-1.5 text-right">{number(d.hours)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={wrap} className="relative" onMouseLeave={() => setActive(null)}>
          <svg width={width} height={H} role="img" aria-label={`Grafik pendapatan harian, ${days.length} hari. Tertinggi ${days[best] ? `${dayLong(days[best].date)}, ${rupiah(days[best].revenue)}` : "-"}.`} className="block overflow-visible">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--color-slate-200)" strokeWidth={1} shapeRendering="crispEdges" />
                <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-slate-500 text-[11px] tabular-nums">
                  {t === 0 ? "0" : rupiahShort(t)}
                </text>
              </g>
            ))}
            {days.map((d, i) => {
              const cx0 = PAD.left + band * i + band / 2;
              const h = Math.max(0, PAD.top + plotH - y(d.revenue));
              const x = cx0 - barW / 2;
              const r = Math.min(4, h, barW / 2);
              const yTop = PAD.top + plotH - h;
              const base = PAD.top + plotH;
              // Rounded data end (top), square at the baseline.
              const path = h > 0 ? `M${x},${base} V${yTop + r} Q${x},${yTop} ${x + r},${yTop} H${x + barW - r} Q${x + barW},${yTop} ${x + barW},${yTop + r} V${base} Z` : "";
              return (
                <g key={d.date}>
                  {path && <path d={path} fill={active === i ? "var(--color-brand-800)" : "var(--color-brand-600)"} />}
                  {i % labelEvery === 0 && (
                    <text x={cx0} y={H - 8} textAnchor="middle" className={cx("text-[11px]", active === i ? "fill-slate-900 font-medium" : "fill-slate-500")}>
                      {shortDay(d.date, days.length <= 14)}
                    </text>
                  )}
                  {/* Hit target: the whole day band, taller and wider than the bar. */}
                  <rect
                    x={PAD.left + band * i}
                    y={PAD.top}
                    width={band}
                    height={plotH}
                    fill="transparent"
                    tabIndex={0}
                    role="graphics-symbol"
                    aria-label={`${dayLong(d.date)}: pendapatan ${rupiah(d.revenue)}, ${d.bookings} booking`}
                    onMouseEnter={() => setActive(i)}
                    onFocus={() => setActive(i)}
                    onBlur={() => setActive(null)}
                    className="cursor-default outline-none focus-visible:stroke-brand-600 focus-visible:stroke-2"
                  />
                </g>
              );
            })}
            <line x1={PAD.left} x2={width - PAD.right} y1={PAD.top + plotH} y2={PAD.top + plotH} stroke="var(--color-slate-300)" strokeWidth={1} shapeRendering="crispEdges" />
          </svg>

          {a && active !== null && (
            <div
              className="pointer-events-none absolute z-10 w-48 rounded-lg bg-white px-3 py-2 text-xs shadow-lg ring-1 ring-slate-200"
              style={{
                left: Math.min(Math.max(0, PAD.left + band * active + band / 2 - 96), width - 192),
                top: Math.max(0, y(a.revenue) - 92),
              }}
              role="status"
            >
              <p className="font-medium text-slate-900">{dayLong(a.date)}</p>
              <dl className="mt-1 space-y-0.5 tabular-nums">
                <div className="flex justify-between gap-2">
                  <dt className="flex items-center gap-1.5 text-slate-600">
                    <span className="size-2 rounded-sm bg-brand-600" aria-hidden="true" />
                    Pendapatan
                  </dt>
                  <dd className="font-semibold text-slate-900">{rupiah(a.revenue)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-600">Booking</dt>
                  <dd className="text-slate-900">{number(a.bookings)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-600">Jam terpakai</dt>
                  <dd className="text-slate-900">{number(a.hours)} jam</dd>
                </div>
              </dl>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
