// Public proof check: a dairy types the code (or scans the QR, which opens this page with the code filled in).
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getJson, fmtDate, titleCase } from '../api.js';
import { Field, SampleTag } from '../components/ui.jsx';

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

  const tone = { CLEAN: 'border-emerald-500 bg-emerald-50', WAITING: 'border-amber-400 bg-amber-50', NOT_FOUND: 'border-red-400 bg-red-50' };

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Check a clean-milk proof</h1>
        <p className="text-sm text-slate-500">For dairies and milk buyers. Type the code the farmer shows or reads out.</p>
      </div>

      <form onSubmit={submit} className="flex gap-2">
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="PR-7K3M-Q9TX"
          className="flex-1 rounded-lg border border-slate-300 bg-white px-4 py-3 font-mono text-lg tracking-widest uppercase"
          aria-label="Proof code"
        />
        <button disabled={busy} className="rounded-lg bg-emerald-700 px-5 py-3 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
          {busy ? 'Checking…' : 'Check'}
        </button>
      </form>

      {result && (
        <div className={`rounded-2xl border-2 p-5 ${tone[result.status]}`}>
          <div className="flex items-center gap-2 text-xl font-bold">
            <span aria-hidden>{result.status === 'CLEAN' ? '✅' : result.status === 'WAITING' ? '⏳' : '❌'}</span>
            {result.status === 'CLEAN' && 'Valid: milk can be sold'}
            {result.status === 'WAITING' && 'Not yet: waiting period still running'}
            {result.status === 'NOT_FOUND' && 'No proof found for this code'}
            {result.isSample && <SampleTag />}
          </div>
          <div className="mt-1 font-mono text-sm text-slate-600">{result.code}</div>
          {result.status === 'NOT_FOUND' ? (
            <p className="mt-3 text-sm text-red-800">Check the code with the farmer. Do not accept the milk on this proof.</p>
          ) : (
            <dl className="mt-4 grid grid-cols-2 gap-4">
              <Field label="Animal">{titleCase(result.animal?.type)} {result.animal?.tag && `· ${result.animal.tag}`}</Field>
              <Field label="Village">{result.village ?? '—'}</Field>
              <Field label="Medicine">{result.medicine ?? '—'}</Field>
              <Field label="Milk waiting period">{result.waitingDays != null ? `${result.waitingDays} days` : '—'}</Field>
              <Field label={result.status === 'CLEAN' ? 'Milk safe since' : 'Milk safe from'}>{fmtDate(result.withdrawalEndsAt)}</Field>
              <Field label="Proof issued">{result.cleanMilkIssuedAt ? fmtDate(result.cleanMilkIssuedAt) : 'Not yet'}</Field>
            </dl>
          )}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
        <div className="mb-1 font-semibold text-slate-800">No internet or no smartphone?</div>
        Send <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">VERIFY PR-XXXX-XXXX</span> from any phone to the
        PashuRakshak number (WhatsApp now, SMS once connected) and the answer comes back as a message.
        The farmer's phone number is never shown.
      </div>
    </div>
  );
}
