import { useParams } from 'react-router-dom';
import { usePoll, fmtDate, fmtDateTime, titleCase } from '../api.js';
import { Loading, Field, SampleTag } from '../components/ui.jsx';

// A page a dairy could open: proof that the milk waiting period was observed.
export default function CleanMilk() {
  const { treatmentId } = useParams();
  const { data: p, error } = usePoll(`/api/clean-milk/${treatmentId}`, 5000);
  if (!p) return <Loading error={error} />;

  const clean = p.status === 'CLEAN';
  return (
    <div className="mx-auto max-w-xl">
      <div className={`overflow-hidden rounded-2xl border-2 bg-white shadow-lg ${clean ? 'border-emerald-500' : 'border-amber-400'}`}>
        <div className={`px-6 py-5 text-white ${clean ? 'bg-emerald-600' : 'bg-amber-500'}`}>
          <p className="text-xs font-semibold uppercase tracking-widest opacity-90">PashuRakshak clean-milk proof</p>
          <h1 className="mt-1 text-2xl font-bold">
            {clean ? 'Waiting period completed' : p.status === 'WAITING' ? 'Waiting period running' : 'Waiting period unknown'}
          </h1>
          {clean && <p className="mt-1 text-sm opacity-90">Milk from this animal can be sold from {fmtDate(p.withdrawalEndsAt)}.</p>}
          {!clean && p.withdrawalEndsAt && <p className="mt-1 text-sm opacity-90">Do not sell milk before {fmtDateTime(p.withdrawalEndsAt)}.</p>}
        </div>
        <dl className="grid grid-cols-2 gap-5 p-6">
          <Field label="Animal">{titleCase(p.animal?.type)} {p.animal?.tag && `· ${p.animal.tag}`}</Field>
          <Field label="Village">{p.village ?? '—'}</Field>
          <Field label="Medicine">{p.medicine.brand ?? p.medicine.productId ?? '—'}</Field>
          <Field label="Salts">{p.medicine.saltIds?.join(', ') || '—'}</Field>
          <Field label="Given on">{fmtDateTime(p.givenAt)}</Field>
          <Field label="Milk waiting period">{p.waitingDays?.milk != null ? `${p.waitingDays.milk} days` : 'Unknown'}</Field>
          <Field label="Waiting ends">{fmtDateTime(p.withdrawalEndsAt)}</Field>
          <Field label="Proof issued">{p.cleanMilkIssuedAt ? fmtDateTime(p.cleanMilkIssuedAt) : 'Not yet'}</Field>
        </dl>
        <div className="flex items-center justify-between border-t border-slate-100 px-6 py-3 text-xs text-slate-500">
          <span>Treatment {String(p.treatmentId).slice(-8)} · farmer {p.farmer?.phone}</span>
          {p.isSample && <SampleTag />}
        </div>
      </div>
      <p className="mt-3 text-center text-xs text-slate-500">Waiting periods come only from the vet-checked medicine list.</p>
    </div>
  );
}
