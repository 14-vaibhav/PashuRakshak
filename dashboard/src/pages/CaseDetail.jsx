import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, BookOpen, Check } from 'lucide-react';
import { usePoll, fmtDate, fmtDateTime, titleCase } from '../api.js';
import { AnimalIcon, TriageBadge, flagText, VerdictBadge, StatusBadge, SampleTag, Card, Loading, Field } from '../components/ui.jsx';
import CaseStory from '../components/CaseStory.jsx';
import DemoBar from '../components/DemoBar.jsx';

export const CHANNEL_LABEL = {
  whatsapp: 'WhatsApp (smartphone)',
  sms: 'SMS (basic phone)',
  ivr: 'Voice call (keypad)',
};

/** Where the case is: reported, medicine checked, followed up, closed. */
function Progress({ c, treatments, checkIns }) {
  const answered = checkIns.filter((ci) => ['DAY1', 'DAY3', 'DAY7'].includes(ci.kind) && ci.answer).length;
  const steps = [
    ['Reported', true, fmtDate(c.openedAt)],
    ['Medicine checked', treatments.length > 0, treatments.length ? fmtDate(treatments[0].givenAt) : 'Waiting for a photo'],
    ['Followed up', answered > 0, answered ? `${answered} ${answered === 1 ? 'answer' : 'answers'}` : 'No answer yet'],
    ['Closed', c.status === 'CLOSED', c.status === 'CLOSED' ? titleCase(c.outcome) : 'Still open'],
  ];
  return (
    <ol className="panel grid grid-cols-2 gap-4 p-5 sm:grid-cols-4">
      {steps.map(([name, done, detail], i) => (
        <li key={name} className="flex items-center gap-3">
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${done ? 'bg-brand text-white' : 'border-2 border-dashed border-slate-300 text-slate-500'}`}>
            {done ? <Check size={18} strokeWidth={3} aria-label="Done" /> : i + 1}
          </span>
          <span className="min-w-0 leading-tight"><span className="block text-sm font-semibold text-slate-900">{name}</span><span className="block text-xs text-slate-500">{detail}</span></span>
        </li>
      ))}
    </ol>
  );
}

export default function CaseDetail({ demoMode }) {
  const { id } = useParams();
  const { data, error, reload } = usePoll(`/api/cases/${id}`, 3000); // live: polls every 3 s
  if (!data) return <Loading error={error} />;
  const { case: c, farmer, animal, treatments, checkIns } = data;
  const milkTreatment = treatments.find((t) => t.withdrawalEndsAt);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to="/cases" className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 hover:text-slate-900"><ArrowLeft size={16} aria-hidden />All cases</Link>
          <h1 className="mt-2 flex flex-wrap items-center gap-3 text-[28px] font-bold leading-tight text-slate-900">
            <AnimalIcon type={animal?.type} className="h-12 w-12 text-2xl" />
            {titleCase(animal?.type)} {animal?.name && <span className="text-slate-500">“{animal.name}”</span>}
            <StatusBadge status={c.status} outcome={c.outcome} />
            {c.triageLevel && <TriageBadge level={c.triageLevel} />}
            {c.isSample && <SampleTag />}
          </h1>
        </div>
        {animal && <Link to={`/animals/${animal._id}`} className="btn btn-primary"><BookOpen size={17} aria-hidden />Open passbook</Link>}
      </div>

      <Progress c={c} treatments={treatments} checkIns={checkIns} />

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
                  {t.withdrawalEndsAt && <Link to={`/clean-milk/${t._id}`} className="text-emerald-700 hover:underline">Waiting-period record</Link>}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
