// Public waiting-period record check: a dairy types the code (or scans the QR, which opens this page with the code filled in).
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getJson, fmtDate, titleCase } from '../api.js';
import { Field, SampleTag, milkHoldText, milkOnHold } from '../components/ui.jsx';

export default function Verify() {
  const [params, setParams] = useSearchParams();
  const [code, setCode] = useState(params.get('code') ?? '');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  const check = async (c) => {
    if (!c.trim()) return;
    setBusy(true);
    try {
      setResult(await getJson(`/api/verify/${encodeURIComponent(c.trim())}`));
    } catch {
      setResult({ status: 'NOT_FOUND', code: c.trim().toUpperCase() });
    } finally {
      setBusy(false);
    }
  };

  // Opened from a QR code (?code=...): check straight away.
  useEffect(() => {
    if (params.get('code')) check(params.get('code'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = (e) => {
    e.preventDefault();
    setParams(code ? { code } : {});
    check(code);
  };

  const held = result?.status === 'WAITING' && milkOnHold(result.blockers);
  const tone = { CLEAN: 'border-emerald-500 bg-emerald-50', WAITING: 'border-amber-400 bg-amber-50', NOT_FOUND: 'border-red-400 bg-red-50' };

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <div>
        <h1 className="text-[28px] font-bold leading-tight text-slate-900">Check a milk waiting-period record</h1>
        <p className="text-sm text-slate-500">For dairies and milk buyers. Type the code the farmer shows or reads out.</p>
      </div>

      <form onSubmit={submit} className="flex gap-2">
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="PR-7K3M-Q9TX"
          className="input min-w-0 flex-1 font-mono tracking-widest uppercase"
          aria-label="Record code"
        />
        <button disabled={busy} className="btn btn-primary">
          {busy ? 'Checking…' : 'Check'}
        </button>
      </form>

      {result && (
        <div className={`animate-rise rounded-2xl border-2 p-5 ${tone[result.status]}`}>
          <div className="flex items-center gap-2 text-xl font-bold">
            <span aria-hidden>{result.status === 'CLEAN' ? '✅' : result.status === 'WAITING' ? '⏳' : '❌'}</span>
            {result.status === 'CLEAN' && 'Valid: milk can be sold'}
            {result.status === 'WAITING' && (held ? 'On hold: do not accept this milk yet' : 'Not yet: waiting period still running')}
            {result.status === 'NOT_FOUND' && 'No record found for this code'}
            {result.isSample && <SampleTag />}
          </div>
          <div className="mt-1 font-mono text-sm text-slate-600">{result.code}</div>
          {held && (
            <ul className="mt-3 list-disc pl-5 text-sm text-amber-900">{result.blockers.map((b) => <li key={b}>{milkHoldText(b)}</li>)}</ul>
          )}
          {result.status === 'NOT_FOUND' ? (
            <p className="mt-3 text-sm text-red-800">Check the code with the farmer. Do not accept the milk on this record.</p>
          ) : (
            <dl className="mt-4 grid grid-cols-2 gap-4">
              <Field label="Animal">{titleCase(result.animal?.type)} {result.animal?.tag && `· ${result.animal.tag}`}</Field>
              <Field label="Village">{result.village ?? '—'}</Field>
              <Field label="Medicine">{result.medicine ?? '—'}</Field>
              <Field label="Milk waiting period">{result.waitingDays != null ? `${result.waitingDays} days` : '—'}</Field>
              <Field label={result.status === 'CLEAN' ? 'Milk can be sold since' : held ? 'This medicine’s wait ends' : 'Milk can be sold from'}>{fmtDate(result.withdrawalEndsAt)}</Field>
              <Field label="Record issued">{result.cleanMilkIssuedAt ? fmtDate(result.cleanMilkIssuedAt) : 'Not yet'}</Field>
            </dl>
          )}
        </div>
      )}

      <div className="panel p-5 text-sm text-slate-600">
        <div className="mb-1 font-semibold text-slate-800">No internet or no smartphone?</div>
        Send <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">VERIFY PR-XXXX-XXXX</span> from any phone to the
        PashuRakshak number (WhatsApp now, SMS once connected) and the answer comes back as a message.
        The farmer's phone number is never shown.
      </div>
    </div>
  );
}
