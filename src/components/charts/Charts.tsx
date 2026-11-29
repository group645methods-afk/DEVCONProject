import { useState } from 'react';

/**
 * Small, dependency-free charts for single-series magnitudes.
 *
 * Specs (dataviz skill): one validated hue (brand violet #7c3aed, passes the
 * lightness/chroma/3:1 contrast checks on white), bars <= 24px thick with a 4px
 * rounded data-end and a square baseline, recessive hairline baseline, values in
 * text tokens at the bar tip (never on every gridline), a per-mark hover/focus
 * tooltip, and a visually hidden table so no value depends on sight or hover.
 * A single series needs no legend: the card title names what is plotted.
 */

export interface Datum {
  label: string;
  value: number;
}

const fmt = (n: number) => n.toLocaleString();

function SrTable({ caption, data, valueLabel }: { caption: string; data: Datum[]; valueLabel: string }) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead><tr><th scope="col">Category</th><th scope="col">{valueLabel}</th></tr></thead>
      <tbody>{data.map((d) => <tr key={d.label}><th scope="row">{d.label}</th><td>{d.value}</td></tr>)}</tbody>
    </table>
  );
}

/** Horizontal bars: magnitude per category, sorted by the caller. */
export function BarList({ data, caption, valueLabel = 'Count', empty = 'No data yet' }: {
  data: Datum[]; caption: string; valueLabel?: string; empty?: string;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const max = Math.max(1, ...data.map((d) => d.value));
  if (!data.length || data.every((d) => d.value === 0)) return <p className="py-6 text-center text-sm text-gray-400">{empty}</p>;
  return (
    <div>
      <ul className="space-y-2.5" aria-hidden>
        {data.map((d) => (
          <li key={d.label} className="grid grid-cols-[minmax(90px,140px)_1fr] items-center gap-3">
            <span className="truncate text-sm text-gray-600" title={d.label}>{d.label}</span>
            <div className="relative flex h-6 items-center"
              onPointerEnter={() => setHover(d.label)} onPointerLeave={() => setHover(null)}
              onFocus={() => setHover(d.label)} onBlur={() => setHover(null)} tabIndex={0}>
              <span className="absolute inset-y-0 left-0 border-l border-gray-200" />
              <span className="h-4 rounded-r-[4px] bg-[#7c3aed] transition-[width] duration-300"
                style={{ width: `${d.value === 0 ? 0 : Math.max(1.5, (d.value / max) * 85)}%` }} />
              <span className="ml-2 text-xs font-medium tabular-nums text-gray-800">{fmt(d.value)}</span>
              {hover === d.label && (
                <span role="tooltip" className="pointer-events-none absolute -top-9 left-0 z-10 whitespace-nowrap rounded-md bg-gray-900 px-2 py-1 text-xs text-white shadow-lg">
                  <strong className="font-semibold">{fmt(d.value)}</strong> {d.label}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
      <SrTable caption={caption} data={data} valueLabel={valueLabel} />
    </div>
  );
}

/** Vertical columns over an ordered axis (e.g. months). */
export function ColumnChart({ data, caption, valueLabel = 'Count', empty = 'No data yet', height = 160 }: {
  data: Datum[]; caption: string; valueLabel?: string; empty?: string; height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.value));
  if (!data.length) return <p className="py-6 text-center text-sm text-gray-400">{empty}</p>;
  return (
    <div>
      <div className="flex items-end gap-1 border-b border-gray-200 sm:gap-2" style={{ height }} aria-hidden>
        {data.map((d, i) => (
          <div key={d.label} className="relative flex h-full flex-1 flex-col items-center justify-end"
            onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}
            onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0}>
            {d.value > 0 && <span className="mb-1 text-[11px] font-medium tabular-nums text-gray-700">{fmt(d.value)}</span>}
            <span className="w-full max-w-[24px] rounded-t-[4px] bg-[#7c3aed] transition-[height] duration-300"
              style={{ height: d.value === 0 ? 0 : `${Math.max(3, (d.value / max) * (height - 28))}px` }} />
            {hover === i && (
              <span role="tooltip" className="pointer-events-none absolute -top-2 left-1/2 z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-gray-900 px-2 py-1 text-xs text-white shadow-lg">
                <strong className="font-semibold">{fmt(d.value)}</strong> {d.label}
              </span>
            )}
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-1 sm:gap-2" aria-hidden>
        {data.map((d) => <span key={d.label} className="flex-1 truncate text-center text-[11px] text-gray-500">{d.label}</span>)}
      </div>
      <SrTable caption={caption} data={data} valueLabel={valueLabel} />
    </div>
  );
}

/** "2026-11" → "Nov 26" */
export const monthLabel = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'short', year: '2-digit' });
};

/** Twelve consecutive months centred on now (−5 … +6), zero-filled. */
export function monthSeries(rows: { month: string; events: number }[]): Datum[] {
  const now = new Date();
  const out: Datum[] = [];
  for (let i = -5; i <= 6; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    out.push({ label: monthLabel(key), value: rows.find((r) => r.month === key)?.events ?? 0 });
  }
  return out;
}
