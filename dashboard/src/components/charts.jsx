// Small chart pieces in plain SVG / HTML. Rules (from the dataviz method):
// thin marks with rounded data-ends, one axis, recessive grid, labels in text colours (never the series colour),
// status colours only for states and always with an icon + word, hover tooltip on every mark, a table view.
import { useState } from 'react';

// Status palette (fixed, validated reference palette) + neutral + the one series colour.
export const STATUS = { good: '#0aac23', warning: '#fbb315', serious: '#f18a59', critical: '#dc3c3d', neutral: '#94a3b8' };
export const SERIES = '#257de0';

/** One headline number. */
export function StatTile({ label, value, detail, icon, tone = 'default' }) {
  const ring = { default: 'border-slate-200', good: 'border-emerald-200', critical: 'border-red-200', warning: 'border-amber-200' }[tone];
  return (
    <div className={`rounded-xl border bg-white p-4 shadow-sm ${ring}`}>
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
        {icon && <span aria-hidden>{icon}</span>}{label}
      </div>
      <div className="mt-1 text-3xl font-bold tabular-nums text-slate-900">{value}</div>
      {detail && <div className="mt-1 text-xs text-slate-500">{detail}</div>}
    </div>
  );
}

/**
 * Horizontal bars, one row per category. Every row shows its label and value as text, so colour is never
 * the only carrier. rows: [{ key, label, value, color, icon? }].
 */
export function BarList({ rows, unit = '', emptyText = 'No data yet.' }) {
  const [hover, setHover] = useState(null);
  const total = rows.reduce((s, r) => s + r.value, 0);
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!total) return <p className="text-sm text-slate-500">{emptyText}</p>;
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => {
        const pct = total ? Math.round((r.value / total) * 100) : 0;
        return (
          <li
            key={r.key}
            onMouseEnter={() => setHover(r.key)}
            onMouseLeave={() => setHover(null)}
            className="relative"
          >
            <div className="mb-1 flex items-baseline justify-between text-sm">
              <span className="flex items-center gap-1.5 text-slate-700">{r.icon && <span aria-hidden>{r.icon}</span>}{r.label}</span>
              <span className="font-semibold tabular-nums text-slate-900">{r.value}{unit}</span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-100">
              <div
                className="h-2.5 rounded-full transition-all"
                style={{ width: `${(r.value / max) * 100}%`, minWidth: r.value ? 6 : 0, background: r.color, opacity: hover && hover !== r.key ? 0.45 : 1 }}
              />
            </div>
            {hover === r.key && (
              <div className="pointer-events-none absolute -top-8 right-0 z-10 rounded-md bg-slate-900 px-2 py-1 text-xs text-white shadow">
                {r.label}: {r.value} of {total} ({pct}%)
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const niceMax = (m) => {
  if (m <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(m));
  return Math.ceil(m / step) * step;
};
const shortDate = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

/** Daily columns (one series: no legend, the card title names it) with hover tooltip and a table toggle. */
export function DailyColumns({ data, label = 'cases' }) {
  const [hover, setHover] = useState(null);
  const [asTable, setAsTable] = useState(false);
  const W = 640, H = 200, padL = 28, padB = 22, padT = 10;
  const max = niceMax(Math.max(0, ...data.map((d) => d.value)));
  const n = data.length;
  const slot = (W - padL) / n;
  const barW = Math.max(3, Math.min(14, slot - 2)); // 2px surface gap between bars
  const y = (v) => padT + (H - padT - padB) * (1 - v / max);
  const ticks = [0, max / 2, max];

  return (
    <div>
      <div className="mb-2 flex justify-end">
        <button onClick={() => setAsTable((x) => !x)} className="text-xs font-medium text-slate-500 hover:text-slate-800">
          {asTable ? 'Show chart' : 'Show as table'}
        </button>
      </div>
      {asTable ? (
        <div className="max-h-56 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="text-xs uppercase text-slate-500"><tr><th className="py-1 text-left">Date</th><th className="py-1 text-right">{label}</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {[...data].reverse().map((d) => (
                <tr key={d.date}><td className="py-1">{shortDate(d.date)}</td><td className="py-1 text-right tabular-nums">{d.value}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative">
          <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${label} per day`}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={padL} x2={W} y1={y(t)} y2={y(t)} stroke="#e2e8f0" strokeWidth="1" />
                <text x={padL - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill="#64748b">{t}</text>
              </g>
            ))}
            {data.map((d, i) => {
              const x = padL + i * slot + (slot - barW) / 2;
              const top = y(d.value);
              const base = y(0);
              const h = base - top;
              const r = Math.min(4, barW / 2, h);
              // Rounded top only: the data-end is rounded, the baseline end stays square.
              const path = h > 0
                ? `M${x},${base} L${x},${top + r} Q${x},${top} ${x + r},${top} L${x + barW - r},${top} Q${x + barW},${top} ${x + barW},${top + r} L${x + barW},${base} Z`
                : '';
              return (
                <g key={d.date} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                  {/* hit target is the full column, larger than the mark */}
                  <rect x={padL + i * slot} y={padT} width={slot} height={H - padT - padB} fill={hover === i ? '#f1f5f9' : 'transparent'} />
                  {path && <path d={path} fill={SERIES} opacity={hover === null || hover === i ? 1 : 0.5} />}
                  {/* weekly labels, plus the last day; skip a weekly label that would collide with the last one */}
                  {((i % 7 === 0 && i <= n - 5) || i === n - 1) && (
                    <text
                      x={i === n - 1 ? padL + (i + 1) * slot : padL + i * slot + slot / 2}
                      y={H - 6}
                      textAnchor={i === n - 1 ? 'end' : 'middle'}
                      fontSize="10"
                      fill="#64748b"
                    >{shortDate(d.date)}</text>
                  )}
                </g>
              );
            })}
          </svg>
          {hover !== null && (
            <div
              className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-md bg-slate-900 px-2 py-1 text-xs text-white shadow"
              style={{ left: `${((padL + hover * slot + slot / 2) / W) * 100}%` }}
            >
              {shortDate(data[hover].date)}: <strong>{data[hover].value}</strong> {label}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
