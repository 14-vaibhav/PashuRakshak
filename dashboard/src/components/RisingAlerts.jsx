// "Cases rising" early warning: a banner on every staff page, a pop-up when a new trend appears,
// and a card with a 14-day mini chart. Rule (server, trends.js): 3+ cases in 7 days and at least
// double the 7 days before. Always "rising", never a disease.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronsUp, TrendingUp, X } from 'lucide-react';
import { usePoll, titleCase } from '../api.js';
import { STATUS } from './charts.jsx';

const LEVEL = {
  RISING_FAST: { label: 'Rising fast', icon: ChevronsUp, color: STATUS.critical, box: 'border-red-300 bg-red-50', text: 'text-red-800' },
  RISING: { label: 'Cases rising', icon: TrendingUp, color: STATUS.serious, box: 'border-orange-300 bg-orange-50', text: 'text-orange-900' },
};
const what = (t) => (t.sign ? titleCase(t.sign) : 'All problems');
const change = (t) => (t.previous === 0 ? `${t.recent} this week, none the week before` : `${t.recent} this week vs ${t.previous} the week before (+${t.changePct}%)`);
const DISMISSED_KEY = 'pr.risingDismissed';

/** 14 small daily bars: the older week light, this week in the level's colour. */
export function Sparkline({ daily, color }) {
  const max = Math.max(1, ...daily);
  const W = 112, H = 28, gap = 2, bw = (W - gap * (daily.length - 1)) / daily.length;
  return (
    <svg width={W} height={H} role="img" aria-label={`Daily cases, last ${daily.length} days`}>
      {daily.map((v, i) => {
        const h = v ? Math.max(2, (v / max) * H) : 0;
        return (
          <rect key={i} x={i * (bw + gap)} y={H - h} width={bw} height={h} rx={1.5}
            style={{ fill: i >= daily.length / 2 ? color : 'var(--color-slate-300)' }}>
            <title>{`${v} case${v === 1 ? '' : 's'}, ${daily.length - 1 - i} days ago`}</title>
          </rect>
        );
      })}
    </svg>
  );
}

/** Banner + pop-up for new trends. Shown on every page for admin, vet and department. */
export function RisingBanner() {
  const { data } = usePoll('/api/trends', 15000);
  const [dismissed, setDismissed] = useState(() => {
    try { return JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]'); } catch { return []; }
  });
  const [toast, setToast] = useState(null);
  const seen = useRef(null);

  // A pop-up when a trend appears (or grows) while the dashboard is open. Not on the first load.
  useEffect(() => {
    if (!data) return;
    const ids = data.items.map((t) => t.id);
    if (seen.current) {
      const fresh = data.items.find((t) => !seen.current.has(t.id));
      if (fresh) {
        setToast(fresh);
        const timer = setTimeout(() => setToast(null), 9000);
        seen.current = new Set(ids);
        return () => clearTimeout(timer);
      }
    }
    seen.current = new Set(ids);
  }, [data]);

  const dismiss = (id) => {
    const next = [...dismissed, id].slice(-200);
    setDismissed(next);
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
  };

  const visible = (data?.items ?? []).filter((t) => !dismissed.includes(t.id));
  return (
    <>
      {visible.length > 0 && (
        <div className="space-y-2 print:hidden" role="status" aria-live="polite">
          {visible.slice(0, 3).map((t) => {
            const lv = LEVEL[t.level];
            return (
              <div key={t.id} className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-2.5 ${lv.box}`}>
                <div className={`flex items-center gap-2 text-sm ${lv.text}`}>
                  <lv.icon size={18} aria-hidden />
                  <strong>{lv.label}:</strong>
                  <span>{what(t)} in <strong>{t.village}</strong>, {change(t)}</span>
                </div>
                <div className="flex items-center gap-3">
                  <Link to={`/map?village=${encodeURIComponent(t.village)}`} className={`text-sm font-semibold underline ${lv.text}`}>See on map</Link>
                  <button onClick={() => dismiss(t.id)} className="text-sm text-slate-500 hover:text-slate-800" aria-label="Dismiss this alert"><X size={16} /></button>
                </div>
              </div>
            );
          })}
          {visible.length > 3 && <div className="text-xs text-slate-500">+ {visible.length - 3} more on the Overview page</div>}
        </div>
      )}
      {toast && (
        <div className="fixed bottom-5 right-5 z-[1000] w-80 rounded-xl border border-orange-300 bg-surface p-4 shadow-xl print:hidden" role="alert">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-orange-900">New: {LEVEL[toast.level].label}</div>
            <button onClick={() => setToast(null)} className="text-slate-400 hover:text-slate-700" aria-label="Close"><X size={16} /></button>
          </div>
          <p className="mt-1 text-sm text-slate-700">{what(toast)} in <strong>{toast.village}</strong>: {change(toast)}.</p>
          <Link to={`/map?village=${encodeURIComponent(toast.village)}`} className="mt-2 inline-block text-sm font-semibold text-emerald-700 hover:underline">See on map</Link>
        </div>
      )}
    </>
  );
}

/** Card for the Overview page: every rising trend with its 14-day mini chart. */
export function RisingCard() {
  const { data } = usePoll('/api/trends', 15000);
  if (!data) return null;
  const r = data.rule;
  return (
    <section className="panel">
      <header className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4">
        <h2 className="text-base font-semibold text-slate-900">Cases rising</h2>
        <span className="text-xs text-slate-500">Rule: {r.minCases}+ cases in {r.windowDays} days and at least {r.factor}x the {r.windowDays} days before</span>
      </header>
      <div className="p-5">
        {data.items.length === 0 ? (
          <p className="text-sm text-slate-500">No problem is rising in any village right now.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {data.items.map((t) => {
              const lv = LEVEL[t.level];
              return (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                      <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold ${lv.box} ${lv.text}`}>
                        <lv.icon size={13} strokeWidth={2.4} aria-hidden />{lv.label}
                      </span>
                      {what(t)} · {t.village}
                    </div>
                    <div className="text-xs text-slate-500">{change(t)}</div>
                  </div>
                  <div className="flex items-center gap-3">
                    <Sparkline daily={t.daily} color={lv.color} />
                    <Link to={`/map?village=${encodeURIComponent(t.village)}`} className="text-xs font-semibold text-emerald-700 hover:underline">See on map</Link>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

/** Villages with any rising trend, for the map. */
export function useRisingVillages() {
  const { data } = usePoll('/api/trends', 15000);
  const by = new Map();
  for (const t of data?.items ?? []) {
    const cur = by.get(t.village);
    if (!cur || t.level === 'RISING_FAST') by.set(t.village, { level: t.level, items: [...(cur?.items ?? []), t] });
    else cur.items.push(t);
  }
  return by;
}

export { LEVEL as RISING_LEVEL, what as risingWhat, change as risingChange };
