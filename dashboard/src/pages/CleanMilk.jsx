import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { usePoll, fmtDate, fmtDateTime, titleCase } from '../api.js';
import { Loading, Field, SampleTag } from '../components/ui.jsx';

// A page a dairy could open: proof that the milk waiting period was observed.
// The QR code points back to this page, so a printed proof can be checked on a phone.
export default function CleanMilk() {
  const { treatmentId } = useParams();
  const { data: p, error } = usePoll(`/api/clean-milk/${treatmentId}`, 5000);
  const [qr, setQr] = useState(null);
  // The QR opens the public Verify page with the proof code filled in, so a scan runs the real check.
  const url = p?.proofCode ? `${window.location.origin}/verify?code=${encodeURIComponent(p.proofCode)}` : null;

  useEffect(() => {
    if (!url) return;
    QRCode.toDataURL(url, { margin: 1, width: 168, color: { dark: '#0f172a', light: '#ffffff' } })
      .then(setQr)
      .catch(() => setQr(null));
  }, [url]);

  if (!p) return <Loading error={error} />;
  const clean = p.status === 'CLEAN';
  const isLocal = /localhost|127\.0\.0\.1/.test(url);

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-3 flex justify-end gap-2 print:hidden">
        <button onClick={() => window.print()} className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800">
          Print proof
        </button>
      </div>

      <div className={`overflow-hidden rounded-2xl border-2 bg-white shadow-lg print:shadow-none ${clean ? 'border-emerald-500' : 'border-amber-400'}`}>
        <div className={`px-6 py-5 text-white print:text-black ${clean ? 'bg-emerald-600 print:bg-white' : 'bg-amber-500 print:bg-white'}`}>
          <p className="text-xs font-semibold uppercase tracking-widest opacity-90">PashuRakshak clean-milk proof</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold">
            <span aria-hidden>{clean ? '✅' : '⏳'}</span>
            {clean ? 'Waiting period completed' : p.status === 'WAITING' ? 'Waiting period running' : 'Waiting period unknown'}
          </h1>
          {clean && <p className="mt-1 text-sm opacity-90">Milk from this animal can be sold from {fmtDate(p.withdrawalEndsAt)}.</p>}
          {!clean && p.withdrawalEndsAt && <p className="mt-1 text-sm opacity-90">Do not sell milk before {fmtDateTime(p.withdrawalEndsAt)}.</p>}
        </div>

        <div className="grid gap-6 p-6 sm:grid-cols-[1fr_auto]">
          <dl className="grid grid-cols-2 gap-5">
            {p.proofCode && (
              <div className="col-span-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3">
                <dt className="text-xs uppercase tracking-wide text-slate-500">Proof code: read out or text VERIFY + code</dt>
                <dd className="mt-0.5 font-mono text-2xl font-bold tracking-[0.2em] text-slate-900">{p.proofCode}</dd>
              </div>
            )}
            <Field label="Animal">{titleCase(p.animal?.type)} {p.animal?.tag && `· ${p.animal.tag}`}</Field>
            <Field label="Village">{p.village ?? '—'}</Field>
            <Field label="Medicine">{p.medicine.brand ?? p.medicine.productId ?? '—'}</Field>
            <Field label="Salts">{p.medicine.saltIds?.join(', ') || '—'}</Field>
            <Field label="Given on">{fmtDateTime(p.givenAt)}</Field>
            <Field label="Milk waiting period">{p.waitingDays?.milk != null ? `${p.waitingDays.milk} days` : 'Unknown'}</Field>
            <Field label="Waiting ends">{fmtDateTime(p.withdrawalEndsAt)}</Field>
            <Field label="Proof issued">{p.cleanMilkIssuedAt ? fmtDateTime(p.cleanMilkIssuedAt) : 'Not yet'}</Field>
          </dl>
          {qr && (
            <div className="flex flex-col items-center justify-start gap-1">
              <img src={qr} alt="QR code linking to this proof" className="h-36 w-36 rounded-lg border" />
              <span className="text-[11px] text-slate-500">Scan to check this proof</span>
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
