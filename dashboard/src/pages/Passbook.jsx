import { Link, useParams } from 'react-router-dom';
import { usePoll, fmtDate, titleCase } from '../api.js';
import { TriageBadge, VerdictBadge, StatusBadge, SampleTag, Card, Loading, Field } from '../components/ui.jsx';

export default function Passbook() {
  const { id } = useParams();
  const { data, error } = usePoll(`/api/animals/${id}/passbook`);
  if (!data) return <Loading error={error} />;
  const { animal, farmer, cases } = data;

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">Health passbook</p>
        <h1 className="text-2xl font-bold text-slate-900">{titleCase(animal.type)} {animal.name && `“${animal.name}”`}</h1>
      </div>
      <Card>
        <dl className="grid grid-cols-2 gap-4 md:grid-cols-5">
          <Field label="Owner">{farmer?.phone ?? '—'}</Field>
          <Field label="Age group">{titleCase(animal.ageGroup)}</Field>
          <Field label="Village">{farmer?.village ?? '—'}</Field>
          <Field label="Tag">{animal.tag ?? '—'}</Field>
          <Field label="Cases">{cases.length}</Field>
        </dl>
      </Card>

      <div className="space-y-3">
        {cases.map(({ case: c, treatments, checkIns }) => (
          <Card
            key={c._id}
            title={<span className="flex items-center gap-2">{fmtDate(c.openedAt)} · {titleCase(c.signCategory)} {c.isSample && <SampleTag />}</span>}
            right={<span className="flex items-center gap-2">{c.triageLevel && <TriageBadge level={c.triageLevel} />}<StatusBadge status={c.status} outcome={c.outcome} /></span>}
          >
            <div className="grid gap-3 text-sm md:grid-cols-2">
              <div>
                <div className="mb-1 text-xs uppercase tracking-wide text-slate-500">Medicine</div>
                {treatments.length === 0 ? '—' : treatments.map((t) => (
                  <div key={t._id} className="flex items-center gap-2">
                    {t.label?.brand ?? t.productId ?? 'Unknown'} <VerdictBadge verdict={t.verdict} />
                    {t.withdrawalEndsAt && <Link to={`/clean-milk/${t._id}`} className="text-emerald-700 hover:underline">milk proof</Link>}
                  </div>
                ))}
              </div>
              <div>
                <div className="mb-1 text-xs uppercase tracking-wide text-slate-500">Check-ins</div>
                {checkIns.filter((ci) => ci.answer).map((ci) => `${titleCase(ci.kind)}: ${titleCase(ci.answer)}`).join(' · ') || '—'}
              </div>
            </div>
            <Link to={`/cases/${c._id}`} className="mt-3 inline-block text-sm text-emerald-700 hover:underline">Full timeline →</Link>
          </Card>
        ))}
      </div>
    </div>
  );
}
