import { useEffect, useRef, useState } from 'react';
import { Ban, BellOff, CalendarX, CircleCheck, CircleHelp, House, Siren, Stethoscope, TriangleAlert, WifiOff, X } from 'lucide-react';
import { titleCase } from '../api.js';

const badge = 'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold';

const VERDICT = {
  SAFE: ['Allowed', CircleCheck, 'bg-emerald-100 text-emerald-800'],
  BANNED: ['Banned', Ban, 'bg-red-100 text-red-800'],
  EXPIRED: ['Expired', CalendarX, 'bg-orange-100 text-orange-900'],
  WRONG_ANIMAL: ['Wrong animal', TriangleAlert, 'bg-amber-100 text-amber-900'],
  NOT_IN_LIST: ['Not in list', CircleHelp, 'bg-slate-100 text-slate-700'],
};
export function VerdictBadge({ verdict }) {
  if (!verdict) return <span className="text-slate-400">—</span>;
  const [label, Icon, style] = VERDICT[verdict] ?? [titleCase(verdict), CircleHelp, 'bg-slate-100 text-slate-700'];
  return <span className={`${badge} ${style}`}><Icon size={13} strokeWidth={2.4} aria-hidden />{label}</span>;
}

// How urgent the symptom questions found the case (server: flows/triage.js).
export const TRIAGE = {
  RED: { label: 'Urgent', icon: Siren, style: 'bg-red-100 text-red-800' },
  AMBER: { label: 'See a vet soon', icon: Stethoscope, style: 'bg-amber-100 text-amber-900' },
  GREEN: { label: 'Home care', icon: House, style: 'bg-emerald-100 text-emerald-800' },
};
export function TriageBadge({ level }) {
  const t = TRIAGE[level];
  if (!t) return <span className="text-slate-400">—</span>;
  return <span className={`${badge} ${t.style}`}><t.icon size={13} strokeWidth={2.4} aria-hidden />{t.label}</span>;
}

const ANIMAL_ICON = { cattle: '🐄', buffalo: '🐃', goat: '🐐', sheep: '🐑', pig: '🐖', poultry: '🐓' };
export function AnimalIcon({ type, className = 'h-9 w-9 text-lg' }) {
  return <span className={`inline-flex shrink-0 items-center justify-center rounded-xl bg-emerald-50 ${className}`} aria-hidden>{ANIMAL_ICON[type] ?? '🐾'}</span>;
}

/** Title, one line under it, and controls on the right. */
export function PageHeader({ title, children, right }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[28px] font-bold leading-tight text-slate-900">{title}</h1>
        {children && <p className="mt-0.5 max-w-2xl text-sm text-slate-500">{children}</p>}
      </div>
      {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
    </div>
  );
}

/** Two or three choices in one control. options: [value, label]. */
export function Segmented({ value, onChange, options, label }) {
  return (
    <div role="group" aria-label={label} className="inline-flex whitespace-nowrap rounded-xl border border-slate-200 bg-surface p-1">
      {options.map(([v, text]) => (
        <button key={v} aria-pressed={v === value} onClick={() => onChange(v)}
          className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${v === value ? 'bg-brand text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** Numbers that count up when they first appear or change. */
export function CountUp({ value }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(value); return undefined; }
    const start = performance.now();
    const a = from.current;
    let id;
    const step = (t) => {
      const k = Math.max(0, Math.min(1, (t - start) / 700));
      const v = Math.round(a + (value - a) * (1 - (1 - k) ** 3));
      from.current = v;
      setShown(v);
      if (k < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [value]);
  return <span className="tabular-nums">{shown}</span>;
}

// Why the milk may not be sold yet (server: safety/milkRelease.js).
const MILK_HOLD_TEXT = {
  NOT_SAFE: 'The medicine is not confirmed as allowed for this animal',
  MILK_DAYS_UNKNOWN: 'The milk waiting days for this medicine are not known',
  DOSES_UNKNOWN: 'The number of doses is not known',
  DOSES_NOT_CONFIRMED: 'Not every dose has been confirmed yet',
  WAITING: 'The waiting period is still running',
  OTHER_MEDICINE_WAITING: 'Another medicine for this animal is still in its waiting period',
  OTHER_MEDICINE_UNKNOWN: 'Another medicine for this animal has no known milk waiting days',
};
export const milkHoldText = (code) => MILK_HOLD_TEXT[code] ?? titleCase(code);
/** Held for more than the date, so the date alone must not be shown as "can be sold from". */
export const milkOnHold = (blockers) => (blockers ?? []).some((b) => b !== 'WAITING');

// Why a person should look at a case (Case.flags).
export const FLAG_TEXT = {
  NO_VET_RESPONSE: 'No vet answered the call-back',
  NO_FIRST_AID_MATCH: 'No first-aid advice fitted this problem',
};
export const flagText = (f) => FLAG_TEXT[f] ?? titleCase(f);

const OUTCOME_STYLE = {
  RECOVERED: ['bg-emerald-100 text-emerald-800', CircleCheck],
  REFERRED: ['bg-amber-100 text-amber-900', Stethoscope],
  ESCALATED: ['bg-red-100 text-red-800', Siren],
  DIED: ['bg-slate-200 text-slate-800', X],
  NO_RESPONSE: ['bg-slate-100 text-slate-600', BellOff],
};

export function StatusBadge({ status, outcome }) {
  if (status === 'OPEN') {
    return (
      <span className={`${badge} bg-sky-100 text-sky-900`}>
        <span className="h-1.5 w-1.5 rounded-full bg-sky-600" aria-hidden />Open
      </span>
    );
  }
  const [style, Icon] = OUTCOME_STYLE[outcome] ?? ['bg-slate-100 text-slate-700', CircleHelp];
  return <span className={`${badge} ${style}`}><Icon size={13} strokeWidth={2.4} aria-hidden />{titleCase(outcome ?? status)}</span>;
}

export function SampleTag() {
  return <span className="rounded-md bg-violet-100 px-1.5 py-0.5 font-sans text-[11px] font-semibold text-violet-800">Sample</span>;
}

export function Card({ title, right, children, className = '' }) {
  return (
    <section className={`panel ${className}`}>
      {(title || right) && (
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-5 pt-4">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          {right}
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

export function Loading({ error }) {
  if (error) {
    return (
      <div className="panel mx-auto mt-10 max-w-md p-8 text-center">
        <WifiOff className="mx-auto text-slate-400" size={32} aria-hidden />
        <h2 className="mt-3 text-lg font-semibold text-slate-900">This page could not load</h2>
        <p className="mt-1 text-sm text-slate-600">{error.offline ? 'The server or the database is not answering. Trying again by itself.' : error.message}</p>
      </div>
    );
  }
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading">
      <div className="skeleton h-9 w-56" />
      <div className="grid gap-4 md:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-28" />)}</div>
      <div className="skeleton h-72" />
    </div>
  );
}

export const Field = ({ label, children }) => (
  <div>
    <dt className="text-xs font-medium text-slate-500">{label}</dt>
    <dd className="mt-0.5 text-sm font-semibold text-slate-800">{children}</dd>
  </div>
);
