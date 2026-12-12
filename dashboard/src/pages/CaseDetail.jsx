import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, BookOpen, Check, ListChecks, MessageCircle } from 'lucide-react';
import { usePoll, fmtDate, fmtDateTime, titleCase } from '../api.js';
import { AnimalIcon, TriageBadge, flagText, VerdictBadge, StatusBadge, SampleTag, Card, Loading, Field } from '../components/ui.jsx';
import CaseStory from '../components/CaseStory.jsx';
import DemoBar from '../components/DemoBar.jsx';
import ChatView from '../components/ChatView.jsx';
import EmergencyPanel from '../components/EmergencyPanel.jsx';
import { useT } from '../i18n.js';

export const CHANNEL_LABEL = {
  whatsapp: 'WhatsApp (smartphone)',
  sms: 'SMS (basic phone)',
  ivr: 'Voice call (keypad)',
};

/** Where the case is: reported, medicine checked, followed up, closed. */
function Progress({ c, treatments, checkIns }) {
  const t = useT();
  const answered = checkIns.filter((ci) => ['DAY1', 'DAY3', 'DAY7'].includes(ci.kind) && ci.answer).length;
  const steps = [
    [t('Reported'), true, fmtDate(c.openedAt)],
    [t('Medicine checked'), treatments.length > 0, treatments.length ? fmtDate(treatments[0].givenAt) : t('Waiting for a photo')],
    [t('Followed up'), answered > 0, answered ? t(answered === 1 ? '{n} answer' : '{n} answers', { n: answered }) : t('No answer yet')],
    [t('Closed'), c.status === 'CLOSED', c.status === 'CLOSED' ? t(titleCase(c.outcome)) : t('Still open')],
  ];
  return (
    <ol className="panel grid grid-cols-2 gap-4 p-5 sm:grid-cols-4">
      {steps.map(([name, done, detail], i) => (
        <li key={name} className="flex items-center gap-3">
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${done ? 'bg-brand text-white' : 'border-2 border-dashed border-slate-300 text-slate-500'}`}>
            {done ? <Check size={18} strokeWidth={3} aria-label={t('Done')} /> : i + 1}
          </span>
          <span className="min-w-0 leading-tight"><span className="block text-sm font-semibold text-slate-900">{name}</span><span className="block text-xs text-slate-500">{detail}</span></span>
        </li>
      ))}
    </ol>
  );
}

/** Timeline or WhatsApp chat. A dot on the chat tab when messages arrived since it was last opened. */
function StoryTabs({ data, chat, chatError, canChat }) {
  const t = useT();
  const [tab, setTab] = useState('timeline');
  const [seen, setSeen] = useState(null);
  const count = chat?.messages?.length ?? 0;
  useEffect(() => {
    if (tab === 'chat' || (seen === null && chat)) setSeen(count); // counted from when the chat first loads
  }, [tab, count, seen, chat]);
  const tabs = [['timeline', t('Timeline'), ListChecks], ...(canChat ? [['chat', t('WhatsApp chat'), MessageCircle]] : [])];
  const tabBar = canChat && (
    <div role="tablist" aria-label={t('What happened')} className="inline-flex rounded-xl border border-slate-200 bg-surface p-1">
      {tabs.map(([k, label, Icon]) => (
        <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
          className={`relative flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${tab === k ? 'bg-brand text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
          <Icon size={15} aria-hidden />{label}
          {k === 'chat' && tab !== 'chat' && count > (seen ?? count) && (
            <span className="absolute -right-1 -top-1 flex h-3 w-3"><span className="absolute inset-0 animate-ping rounded-full bg-emerald-400" /><span className="relative h-3 w-3 rounded-full bg-emerald-500" aria-label={t('New messages')} /></span>
          )}
        </button>
      ))}
    </div>
  );
  return (
    <Card title={t('What happened')} right={tabBar} className="lg:col-span-2">
      {tab === 'chat' ? <ChatView chat={chat} error={chatError} openedAt={data.case.openedAt} isSample={data.case.isSample} /> : <CaseStory detail={data} />}
    </Card>
  );
}

export default function CaseDetail({ demoMode, canChat = false }) {
  const t = useT();
  const tr = t; // inside the medicine list, t is a treatment
  const { id } = useParams();
  const { data, error, reload } = usePoll(`/api/cases/${id}`, 3000); // live: polls every 3 s
  const farmerId = canChat && data && !data.case.isSample ? data.farmer?._id : null;
  const { data: chat, error: chatError } = usePoll(farmerId ? `/api/chats/${farmerId}` : null, 3000);
  if (!data) return <Loading error={error} />;
  const { case: c, farmer, animal, treatments, checkIns } = data;
  const milkTreatment = treatments.find((t) => t.withdrawalEndsAt);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to="/cases" className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 hover:text-slate-900"><ArrowLeft size={16} aria-hidden />{t('All cases')}</Link>
          <h1 className="mt-2 flex flex-wrap items-center gap-3 text-[28px] font-bold leading-tight text-slate-900">
            <AnimalIcon type={animal?.type} className="h-12 w-12 text-2xl" />
            {t(titleCase(animal?.type))} {animal?.name && <span className="text-slate-500">“{animal.name}”</span>}
            <StatusBadge status={c.status} outcome={c.outcome} />
            {c.triageLevel && <TriageBadge level={c.triageLevel} />}
            {c.isSample && <SampleTag />}
          </h1>
        </div>
        {animal && <Link to={`/animals/${animal._id}`} className="btn btn-primary"><BookOpen size={17} aria-hidden />{t('Open passbook')}</Link>}
      </div>

      <Progress c={c} treatments={treatments} checkIns={checkIns} />

      <EmergencyPanel c={c} firstAidAt={data.firstAid?.at} />

      {c.flags?.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span className="font-semibold">{t('Needs attention')}:</span> {c.flags.map(flagText).join(' · ')}
        </div>
      )}

      {demoMode && <DemoBar caseId={c._id} open={c.status === 'OPEN'} hasMilk={Boolean(milkTreatment)} onDone={reload} />}

      <div className="grid gap-4 lg:grid-cols-3">
        <StoryTabs data={data} chat={chat} chatError={chatError} canChat={canChat} />

        <div className="space-y-4">
          <Card title={t('Case')}>
            <dl className="grid grid-cols-2 gap-4">
              <Field label={t('Farmer')}>{farmer?.phone ?? '—'}</Field>
              <Field label={t('Reached by')}>{CHANNEL_LABEL[farmer?.channel ?? 'whatsapp']}</Field>
              {data.reportedBy && (
                <div className="col-span-2">
                  <Field label="Reported by">{titleCase(data.reportedBy.role)} {data.reportedBy.phone} (farmer has no smartphone)</Field>
                </div>
              )}
              <Field label={t('Village')}>{c.village ?? '—'}</Field>
              <Field label={t('Problem')}>{t(titleCase(c.signCategory))}</Field>
              <Field label={t('Age group')}>{t(titleCase(c.ageGroup))}</Field>
              <Field label={t('Opened')}>{fmtDateTime(c.openedAt)}</Field>
              <Field label={t('Consent')}>{c.consentRecordedAt ? `${t('Yes')}, ${fmtDate(c.consentRecordedAt)}` : t('Not given')}</Field>
              <Field label={t('Closed')}>{c.closedAt ? fmtDateTime(c.closedAt) : '—'}</Field>
            </dl>
          </Card>

          <Card title={t('Medicine checked')}>
            {treatments.length === 0 && <p className="text-sm text-slate-500">{t('Waiting for a medicine photo.')}</p>}
            <ul className="space-y-4">
              {treatments.map((t) => (
                <li key={t._id} className="space-y-1 text-sm">
                  {t.photoUrl && (
                    <img src={t.photoUrl} alt="medicine label" className="mb-2 max-h-48 w-full rounded-lg border object-cover" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                  )}
                  <div className="flex items-center gap-2 font-semibold text-slate-800">{t.label?.brand ?? t.productId ?? 'Unknown'} <VerdictBadge verdict={t.verdict} /></div>
                  {t.label?.salt && <div className="text-slate-600">{t.label.salt} {t.label.strength && `· ${t.label.strength}`}</div>}
                  <div className="text-slate-500">{tr('Salts')}: {t.saltIds?.join(', ') || '—'}</div>
                  <div className="text-slate-600">{tr('Milk waiting')}: {t.waitingDays?.milk != null ? tr('{n} days', { n: t.waitingDays.milk }) : tr('unknown')}</div>
                  {t.withdrawalEndsAt && <Link to={`/clean-milk/${t._id}`} className="text-emerald-700 hover:underline">{tr('Waiting-period record')}</Link>}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
