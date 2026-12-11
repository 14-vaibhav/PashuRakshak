import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { usePoll, fmtDate, fmtDateTime, titleCase } from '../api.js';
import { Loading, Field, SampleTag, milkHoldText, milkOnHold } from '../components/ui.jsx';

// A page a dairy could open: a record that the milk waiting period was observed.
// The QR code points back to this page, so a printed record can be checked on a phone.
export default function CleanMilk() {
  const { treatmentId } = useParams();
  const { data: p, error } = usePoll(`/api/clean-milk/${treatmentId}`, 5000);
  const [qr, setQr] = useState(null);
  // The QR opens the public Verify page with the record code filled in, so a scan runs the real check.
  const url = p?.proofCode ? `${window.location.origin}/verify?code=${encodeURIComponent(p.proofCode)}` : null;

  useEffect(() => {
    if (!url) return;
    QRCode.toDataURL(url, { margin: 1, width: 168, color: { dark: '#0f172a', light: '#ffffff' } })
      .then(setQr)
      .catch(() => setQr(null));
  }, [url]);

  if (!p) return <Loading error={error} />;
  const clean = p.status === 'CLEAN';
  const held = !clean && milkOnHold(p.blockers);
  const endsAt = p.endsAt ?? p.withdrawalEndsAt;
  const isLocal = /localhost|127\.0\.0\.1/.test(url);

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-3 flex justify-end gap-2 print:hidden">
        <button onClick={() => window.print()} className="btn btn-primary">
          Print record
        </button>
      </div>

      <div className={`animate-rise overflow-hidden rounded-2xl border-2 bg-surface shadow-lift print:shadow-none ${clean ? 'border-emerald-500' : 'border-amber-400'}`}>
        <div className={`px-6 py-5 text-white print:text-black ${clean ? 'bg-emerald-600 print:bg-white' : 'bg-amber-600 print:bg-white'}`}>
          <p className="text-xs font-semibold opacity-90">PashuRakshak waiting-period record</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold">
            <span aria-hidden>{clean ? '✅' : '⏳'}</span>
            {clean ? 'Waiting period completed' : held ? 'On hold: do not sell this milk yet' : p.status === 'WAITING' ? 'Waiting period running' : 'Waiting period unknown'}
          </h1>
          {clean && <p className="mt-1 text-sm opacity-90">Milk from this animal can be sold from {fmtDate(endsAt)}.</p>}
          {!clean && !held && endsAt && <p className="mt-1 text-sm opacity-90">Do not sell milk before {fmtDateTime(endsAt)}.</p>}
          {held && (
            <ul className="mt-1 list-disc pl-5 text-sm">{p.blockers.map((b) => <li key={b}>{milkHoldText(b)}</li>)}</ul>
          )}
        </div>

        <div className="grid gap-6 p-6 sm:grid-cols-[1fr_auto]">
          <dl className="grid grid-cols-2 gap-5">
            {p.proofCode && (
              <div className="col-span-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3">
                <dt className="text-xs font-medium text-slate-500">Record code: read out or text VERIFY + code</dt>
                <dd className="mt-0.5 font-mono text-2xl font-bold tracking-[0.2em] text-slate-900">{p.proofCode}</dd>
              </div>
            )}
            <Field label="Animal">{titleCase(p.animal?.type)} {p.animal?.tag && `· ${p.animal.tag}`}</Field>
            <Field label="Village">{p.village ?? '—'}</Field>
            <Field label="Medicine">{p.medicine.brand ?? p.medicine.productId ?? '—'}</Field>
            <Field label="Salts">{p.medicine.saltIds?.join(', ') || '—'}</Field>
            <Field label="Given on">{fmtDateTime(p.givenAt)}</Field>
            <Field label="Milk waiting period">{p.waitingDays?.milk != null ? `${p.waitingDays.milk} days` : 'Unknown'}</Field>
            <Field label={held ? 'This medicine’s wait ends' : 'Waiting ends'}>{fmtDateTime(endsAt)}</Field>
            <Field label="Record issued">{p.cleanMilkIssuedAt ? fmtDateTime(p.cleanMilkIssuedAt) : 'Not yet'}</Field>
          </dl>
          {qr && (
            <div className="flex flex-col items-center justify-start gap-1">
              <img src={qr} alt="QR code linking to this record" className="h-36 w-36 rounded-lg border" />
              <span className="text-[11px] text-slate-500">Scan to check this record</span>
              {isLocal && <span className="max-w-36 text-center text-[10px] text-amber-700 print:hidden">Works on other phones once the dashboard has a public address</span>}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-100 px-6 py-3 text-xs text-slate-500">
          <span>Farmer {p.farmer?.phone}{p.farmer?.channel && p.farmer.channel !== 'whatsapp' ? ' · basic phone' : ''}</span>
          {p.isSample && <SampleTag />}
        </div>
      </div>
      <p className="mt-3 text-center text-xs text-slate-500">Waiting periods come only from the vet-checked medicine list.</p>
    </div>
  );
}
