import { Link, useParams } from 'react-router-dom';
import { usePoll, fmtDate, fmtDateTime, titleCase } from '../api.js';
import { TriageBadge, flagText, VerdictBadge, StatusBadge, SampleTag, Card, Loading, Field } from '../components/ui.jsx';
import CaseStory from '../components/CaseStory.jsx';
import DemoBar from '../components/DemoBar.jsx';

export const CHANNEL_LABEL = {
  whatsapp: '📱 WhatsApp (smartphone)',
  sms: '📟 SMS (basic phone)',
  ivr: '📞 Voice call (keypad)',
};

export default function CaseDetail({ demoMode }) {
  const { id } = useParams();
  const { data, error, reload } = usePoll(`/api/cases/${id}`, 3000); // live: polls every 3 s
  if (!data) return <Loading error={error} />;
  const { case: c, farmer, animal, treatments } = data;
  const milkTreatment = treatments.find((t) => t.withdrawalEndsAt);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to="/cases" className="text-sm text-slate-500 hover:underline">← All cases</Link>
          <h1 className="mt-1 flex items-center gap-3 text-2xl font-bold text-slate-900">
            {titleCase(animal?.type)} {animal?.name && <span className="text-slate-500">“{animal.name}”</span>}
            <StatusBadge status={c.status} outcome={c.outcome} />
            {c.triageLevel && <TriageBadge level={c.triageLevel} />}
            {c.isSample && <SampleTag />}
          </h1>
        </div>
        {animal && <Link to={`/animals/${animal._id}`} className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800">Open passbook</Link>}
      </div>

      {c.flags?.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span className="font-semibold">Needs attention:</span> {c.flags.map(flagText).join(' · ')}
        </div>
      )}

      {demoMode && <DemoBar caseId={c._id} open={c.status === 'OPEN'} hasMilk={Boolean(milkTreatment)} onDone={reload} />}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="What happened" className="lg:col-span-2">
          <CaseStory detail={data} />
        </Card>

        <div className="space-y-4">
          <Card title="Case">
            <dl className="grid grid-cols-2 gap-4">
              <Field label="Farmer">{farmer?.phone ?? '—'}</Field>
              <Field label="Reached by">{CHANNEL_LABEL[farmer?.channel ?? 'whatsapp']}</Field>
              {data.reportedBy && (
                <div className="col-span-2">
                  <Field label="Reported by">{titleCase(data.reportedBy.role)} {data.reportedBy.phone} (farmer has no smartphone)</Field>
                </div>
              )}
              <Field label="Village">{c.village ?? '—'}</Field>
              <Field label="Problem">{titleCase(c.signCategory)}</Field>
              <Field label="Age group">{titleCase(c.ageGroup)}</Field>
              <Field label="Opened">{fmtDateTime(c.openedAt)}</Field>
              <Field label="Consent">{c.consentRecordedAt ? `Yes, ${fmtDate(c.consentRecordedAt)}` : 'Not given'}</Field>
              <Field label="Closed">{c.closedAt ? fmtDateTime(c.closedAt) : '—'}</Field>
            </dl>
          </Card>

          <Card title="Medicine checked">
            {treatments.length === 0 && <p className="text-sm text-slate-500">Waiting for a medicine photo.</p>}
            <ul className="space-y-4">
              {treatments.map((t) => (
                <li key={t._id} className="space-y-1 text-sm">
                  {t.photoUrl && (
                    <img src={t.photoUrl} alt="medicine label" className="mb-2 max-h-48 w-full rounded-lg border object-cover" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                  )}
                  <div className="flex items-center gap-2 font-semibold text-slate-800">{t.label?.brand ?? t.productId ?? 'Unknown'} <VerdictBadge verdict={t.verdict} /></div>
                  {t.label?.salt && <div className="text-slate-600">{t.label.salt} {t.label.strength && `· ${t.label.strength}`}</div>}
                  <div className="text-slate-500">Salts: {t.saltIds?.join(', ') || '—'}</div>
                  <div className="text-slate-600">Milk waiting: {t.waitingDays?.milk != null ? `${t.waitingDays.milk} days` : 'unknown'}</div>
                  {t.withdrawalEndsAt && <Link to={`/clean-milk/${t._id}`} className="text-emerald-700 hover:underline">Clean-milk proof →</Link>}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
