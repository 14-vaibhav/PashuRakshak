import { Link, useParams } from 'react-router-dom';
import { usePoll, fmtDate, titleCase } from '../api.js';
import { AnimalIcon, PageHeader, TriageBadge, VerdictBadge, StatusBadge, SampleTag, Card, Loading, Field } from '../components/ui.jsx';

export default function Passbook() {
  const { id } = useParams();
  const { data, error } = usePoll(`/api/animals/${id}/passbook`);
  if (!data) return <Loading error={error} />;
  const { animal, farmer, cases } = data;

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-4">
        <AnimalIcon type={animal.type} className="h-14 w-14 text-3xl" />
        <PageHeader title={<>{titleCase(animal.type)} {animal.name && `“${animal.name}”`}</>}>Health passbook: every illness, medicine and answer for this animal.</PageHeader>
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
                <div className="mb-1 text-xs font-medium text-slate-500">Medicine</div>
                {treatments.length === 0 ? '—' : treatments.map((t) => (
                  <div key={t._id} className="flex items-center gap-2">
                    {t.label?.brand ?? t.productId ?? 'Unknown'} <VerdictBadge verdict={t.verdict} />
                    {t.withdrawalEndsAt && <Link to={`/clean-milk/${t._id}`} className="text-emerald-700 hover:underline">milk record</Link>}
                  </div>
                ))}
              </div>
              <div>
                <div className="mb-1 text-xs font-medium text-slate-500">Check-ins</div>
                {checkIns.filter((ci) => ci.answer).map((ci) => `${titleCase(ci.kind)}: ${titleCase(ci.answer)}`).join(' · ') || '—'}
              </div>
            </div>
            <Link to={`/cases/${c._id}`} className="mt-3 inline-block text-sm text-emerald-700 hover:underline">Full story</Link>
          </Card>
        ))}
      </div>
    </div>
  );
}
