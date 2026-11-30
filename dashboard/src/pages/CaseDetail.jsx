import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { usePoll, postJson, fmtDate, fmtDateTime, titleCase } from '../api.js';
import { VerdictBadge, StatusBadge, SampleTag, Card, Loading, Field } from '../components/ui.jsx';

const ANSWER_STYLE = {
  BETTER: 'text-emerald-700', YES: 'text-emerald-700', GIVEN: 'text-emerald-700',
  SAME: 'text-amber-700', WORSE: 'text-red-700', NO: 'text-amber-700',
};

function DemoBar({ caseId, open, hasMilk, onDone }) {
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const run = async (day) => {
    setBusy(day);
    setMsg(null);
    try {
      const r = await postJson(`/demo/advance/${caseId}?day=${day}`);
      setMsg({ ok: true, text: `Ran ${r.ran}. Check the phone.` });
      onDone();
    } catch (e) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(null);
    }
  };
  const btn = 'rounded-lg px-3 py-1.5 text-sm font-semibold shadow-sm disabled:opacity-40';
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-violet-300 bg-violet-50 px-4 py-3">
      <span className="mr-1 text-xs font-bold uppercase tracking-wide text-violet-700">Demo</span>
      {[1, 3, 7].map((d) => (
        <button key={d} disabled={!open || busy} onClick={() => run(d)} className={`${btn} bg-violet-600 text-white hover:bg-violet-700`}>
          {busy === d ? '…' : `Jump to day ${d}`}
        </button>
      ))}
      <button disabled={!hasMilk || busy} onClick={() => run('milk')} className={`${btn} bg-white text-violet-700 ring-1 ring-violet-300 hover:bg-violet-100`}>
        End milk waiting period
      </button>
      {msg && <span className={`text-sm ${msg.ok ? 'text-violet-800' : 'text-red-700'}`}>{msg.text}</span>}
    </div>
  );
}

export default function CaseDetail({ demoMode }) {
  const { id } = useParams();
  const { data, error, reload } = usePoll(`/api/cases/${id}`, 3000); // live: polls every 3 s
  if (!data) return <Loading error={error} />;
  const { case: c, farmer, animal, treatments, checkIns } = data;
  const milkTreatment = treatments.find((t) => t.withdrawalEndsAt);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to="/" className="text-sm text-slate-500 hover:underline">← All cases</Link>
          <h1 className="mt-1 flex items-center gap-3 text-2xl font-bold text-slate-900">
            {titleCase(animal?.type)} {animal?.name && <span className="text-slate-500">“{animal.name}”</span>}
            <StatusBadge status={c.status} outcome={c.outcome} />
            {c.isSample && <SampleTag />}
          </h1>
        </div>
        {animal && <Link to={`/animals/${animal._id}`} className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800">Open passbook</Link>}
      </div>

      {demoMode && <DemoBar caseId={c._id} open={c.status === 'OPEN'} hasMilk={Boolean(milkTreatment)} onDone={reload} />}

      <Card title="Case">
        <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Field label="Farmer">{farmer?.phone ?? '—'}</Field>
          <Field label="Village">{c.village ?? '—'}</Field>
          <Field label="Problem">{titleCase(c.signCategory)}</Field>
          <Field label="Opened">{fmtDateTime(c.openedAt)}</Field>
          <Field label="Consent to share">{c.consentRecordedAt ? `Yes, ${fmtDate(c.consentRecordedAt)}` : 'Not given'}</Field>
          <Field label="Closed">{c.closedAt ? fmtDateTime(c.closedAt) : '—'}</Field>
          {c.problemText && <div className="col-span-2"><Field label="Farmer said">{c.problemText}</Field></div>}
        </dl>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Medicine checked">
          {treatments.length === 0 && <p className="text-sm text-slate-500">Waiting for a medicine photo.</p>}
          <ul className="space-y-4">
            {treatments.map((t) => (
              <li key={t._id} className="flex gap-4">
                {t.photoUrl ? (
                  <img src={t.photoUrl} alt="medicine label" className="h-24 w-24 shrink-0 rounded-lg border object-cover" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                ) : <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-xs text-slate-400">no photo</div>}
                <div className="space-y-1 text-sm">
                  <div className="flex items-center gap-2 font-semibold text-slate-800">{t.label?.brand ?? t.productId ?? 'Unknown'} <VerdictBadge verdict={t.verdict} /></div>
                  {t.label?.salt && <div className="text-slate-600">{t.label.salt} {t.label.strength && `· ${t.label.strength}`}</div>}
                  <div className="text-slate-500">Salts: {t.saltIds?.join(', ') || '—'}</div>
                  {t.reasons?.length > 0 && <div className="font-mono text-xs text-slate-500">{t.reasons.join(' · ')}</div>}
                  <div className="text-slate-600">Milk waiting: {t.waitingDays?.milk != null ? `${t.waitingDays.milk} days` : 'unknown'}</div>
                  {t.withdrawalEndsAt && <Link to={`/clean-milk/${t._id}`} className="text-emerald-700 hover:underline">Clean-milk proof →</Link>}
                </div>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Check-ins">
          {checkIns.length === 0 && <p className="text-sm text-slate-500">None scheduled yet.</p>}
          <ol className="relative space-y-3 border-l border-slate-200 pl-5">
            {checkIns.map((ci) => (
              <li key={ci._id}>
                <span className={`absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full ${ci.answer ? 'bg-emerald-500' : ci.sentAt ? 'bg-sky-500' : 'bg-slate-300'}`} />
                <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <span className="font-semibold text-slate-800">{titleCase(ci.kind)}</span>
                  <span className="text-slate-500">due {fmtDateTime(ci.dueAt)}</span>
                </div>
                <div className="text-sm">
                  {ci.answer ? <span className={`font-semibold ${ANSWER_STYLE[ci.answer] ?? ''}`}>Answer: {titleCase(ci.answer)}</span>
                    : ci.sentAt ? <span className="text-sky-700">Sent {fmtDateTime(ci.sentAt)}, waiting for reply{ci.retries ? ' (retried)' : ''}</span>
                      : <span className="text-slate-400">Not sent yet</span>}
                  {ci.actionTaken && <span className="ml-2 font-mono text-xs text-slate-500">{ci.actionTaken}</span>}
                </div>
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </div>
  );
}
