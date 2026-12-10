import { titleCase } from '../api.js';

const VERDICT_STYLE = {
  SAFE: 'bg-emerald-100 text-emerald-800 ring-emerald-300',
  BANNED: 'bg-red-100 text-red-800 ring-red-300',
  EXPIRED: 'bg-orange-100 text-orange-800 ring-orange-300',
  WRONG_ANIMAL: 'bg-amber-100 text-amber-800 ring-amber-300',
  NOT_IN_LIST: 'bg-slate-100 text-slate-700 ring-slate-300',
};

export function VerdictBadge({ verdict }) {
  if (!verdict) return <span className="text-slate-400">—</span>;
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${VERDICT_STYLE[verdict] ?? VERDICT_STYLE.NOT_IN_LIST}`}>
      {titleCase(verdict)}
    </span>
  );
}

// How urgent the symptom questions found the case (server: flows/triage.js).
export const TRIAGE = {
  RED: { label: 'Urgent', icon: '🚨', style: 'bg-red-100 text-red-800 ring-red-300' },
  AMBER: { label: 'See a vet soon', icon: '🩺', style: 'bg-amber-100 text-amber-900 ring-amber-300' },
  GREEN: { label: 'Home care', icon: '🏠', style: 'bg-emerald-100 text-emerald-800 ring-emerald-300' },
};
export function TriageBadge({ level }) {
  const t = TRIAGE[level];
  if (!t) return <span className="text-slate-400">—</span>;
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${t.style}`}>{t.label}</span>;
}

// Why a person should look at a case (Case.flags).
export const FLAG_TEXT = {
  NO_VET_RESPONSE: 'No vet answered the call-back',
  NO_FIRST_AID_MATCH: 'No first-aid advice fitted this problem',
};
export const flagText = (f) => FLAG_TEXT[f] ?? titleCase(f);

const OUTCOME_STYLE = {
  RECOVERED: 'bg-emerald-600 text-white',
  REFERRED: 'bg-amber-500 text-white',
  ESCALATED: 'bg-red-600 text-white',
  DIED: 'bg-slate-700 text-white',
  NO_RESPONSE: 'bg-slate-400 text-white',
};

export function StatusBadge({ status, outcome }) {
  if (status === 'OPEN') {
    return <span className="inline-flex rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-semibold text-sky-800 ring-1 ring-inset ring-sky-300">Open</span>;
  }
  return (
    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${OUTCOME_STYLE[outcome] ?? 'bg-slate-200 text-slate-700'}`}>
      {titleCase(outcome ?? status)}
    </span>
  );
}

export function SampleTag() {
  return <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-violet-700">sample</span>;
}

export function Card({ title, right, children, className = '' }) {
  return (
    <section className={`rounded-xl border border-slate-200 bg-white shadow-sm ${className}`}>
      {(title || right) && (
        <header className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-700">{title}</h2>
          {right}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Loading({ error }) {
  if (error) return <p className="rounded-lg bg-red-50 p-4 text-sm text-red-700">Could not load: {error.message}. Is the server running on :3000?</p>;
  return <p className="p-4 text-sm text-slate-500">Loading…</p>;
}

export const Field = ({ label, children }) => (
  <div>
    <dt className="text-xs uppercase tracking-wide text-slate-500">{label}</dt>
    <dd className="mt-0.5 text-sm font-medium text-slate-800">{children}</dd>
  </div>
);
