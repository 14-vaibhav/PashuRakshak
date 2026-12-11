// A case told as one timeline: what happened, when, and what is coming next.
import { Link } from 'react-router-dom';
import { fmtDateTime, titleCase } from '../api.js';
import { VerdictBadge, TriageBadge, milkHoldText, milkOnHold } from './ui.jsx';

const VERDICT_TEXT = {
  SAFE: 'Allowed for this animal (vet-checked list)',
  BANNED: 'Banned for animals: farmer told to stop',
  EXPIRED: 'Past its expiry date: farmer told to stop',
  WRONG_ANIMAL: 'Not meant for this animal: farmer told to stop',
  NOT_IN_LIST: 'Not in the vet-checked list: farmer told to show a vet',
};
const ANSWER_TEXT = { BETTER: 'Better', SAME: 'Same', WORSE: 'Worse', YES: 'Yes, recovered', NO: 'Not recovered', GIVEN: 'Dose given' };
const ACTION_TEXT = {
  REFERRED: { icon: '🩺', text: 'Referred to a vet: case summary sent to the farmer and para-vet', tone: 'warning' },
  ESCALATED: { icon: '🚨', text: 'Escalated: told to call 1962 now, para-vet alerted', tone: 'critical' },
  RECOVERED: { icon: '✅', text: 'Animal recovered', tone: 'good' },
  NO_RESPONSE: { icon: '🔕', text: 'No reply after a reminder: para-vet told', tone: 'neutral' },
};
// The symptom questions (server: flows/triage.js) in short words.
const QUESTION_TEXT = {
  AGE: 'Age', SINCE: 'Since', EATING: 'Eating', STANDING: 'Standing', SHIVERING: 'Shivering',
  DUNG_BLOOD: 'Blood in dung', MILK_CLOTS: 'Clots in milk', LEG_WEIGHT: 'Weight on leg',
};
const TRIAGE_ANSWER = { FEW_DAYS: '2-3 days', LONG: 'over 3 days', LITTLE: 'a little', DIFFICULT: 'with difficulty', UNKNOWN: 'not clear' };
const TRIAGE_TONE = { RED: 'critical', AMBER: 'warning', GREEN: 'good' };
const KIND = { DAY1: 'Day 1', DAY3: 'Day 3', DAY7: 'Day 7', DOSE: 'Dose', WAITING_END: 'Milk waiting period' };
const OUTCOME = {
  RECOVERED: ['🏁', 'Case closed: recovered', 'good'],
  REFERRED: ['🏁', 'Case closed: referred to a vet', 'warning'],
  ESCALATED: ['🏁', 'Case closed: escalated to 1962', 'critical'],
  NO_RESPONSE: ['🏁', 'Case closed: no response', 'neutral'],
  DIED: ['🏁', 'Case closed: animal died', 'neutral'],
};
const TONE = {
  good: 'border-emerald-300 bg-emerald-50', warning: 'border-amber-300 bg-amber-50', critical: 'border-red-300 bg-red-50',
  neutral: 'border-slate-200 bg-surface', info: 'border-sky-200 bg-surface', future: 'border-dashed border-slate-300 bg-slate-50',
};
const verdictTone = (v) => ({ SAFE: 'good', BANNED: 'critical', EXPIRED: 'critical', WRONG_ANIMAL: 'warning' }[v] ?? 'neutral');

/** Builds the list of events from the case, its treatments and check-ins. */
export function buildStory({ case: c, animal, treatments, checkIns, reportedBy, firstAid, callback }) {
  const ev = [];
  const add = (at, icon, title, body, tone = 'info', extra = {}) => ev.push({ at: at ? new Date(at) : null, icon, title, body, tone, ...extra });

  add(c.openedAt, reportedBy ? '🧑‍⚕️' : '📩',
    reportedBy ? `Case reported by para-vet ${reportedBy.phone} for a farmer without a smartphone` : 'Case opened on WhatsApp',
    [titleCase(animal?.type), c.signCategory && `problem: ${titleCase(c.signCategory)}`, c.problemText && !c.problemText.startsWith('Sample') && `"${c.problemText}"`]
      .filter(Boolean).join(' · '));
  if (c.consentRecordedAt) add(c.consentRecordedAt, '🤝', 'Consent to share recorded', 'Case details may go to the para-vet or vet', 'neutral');

  // The symptom questions, first aid and vet call-back.
  if (c.triage?.length) {
    add(c.triage.at(-1).answeredAt, '❓', 'Symptom questions answered',
      c.triage.map((q) => `${QUESTION_TEXT[q.question] ?? titleCase(q.question)}: ${TRIAGE_ANSWER[q.answer] ?? q.answer.toLowerCase()}`).join(' · '),
      TRIAGE_TONE[c.triageLevel] ?? 'info', { triage: c.triageLevel });
  } else if (c.triageLevel === 'RED') {
    add(firstAid?.at ?? c.openedAt, '🚨', 'Danger sign: no questions asked', '', 'critical', { triage: 'RED' });
  }

  for (const t of treatments) {
    const label = t.label ?? {};
    add(t.givenAt, '📷', label.spokenName ? 'Medicine name said by the farmer' : 'Medicine photo received',
      [label.brand, label.salt, label.strength].filter(Boolean).join(' · ') || 'Label read', 'info', { photoUrl: t.photoUrl });
    add(t.givenAt, verdictTone(t.verdict) === 'good' ? '✅' : verdictTone(t.verdict) === 'critical' ? '⛔' : '⚠️',
      'Verdict sent by text and voice', VERDICT_TEXT[t.verdict] ?? t.verdict, verdictTone(t.verdict), { verdict: t.verdict, reasons: t.reasons });
    if (t.withdrawalEndsAt) {
      const done = Boolean(t.cleanMilkIssuedAt);
      const held = milkOnHold(t.milk?.blockers);
      const why = held ? t.milk.blockers.filter((b) => b !== 'WAITING').map(milkHoldText).join(' · ') : '';
      const title = done ? (held ? 'Waiting-period record issued, now on hold' : 'Waiting period over: milk can be sold, record issued')
        : held ? 'Milk on hold: do not sell yet' : 'Milk can be sold from this date';
      // Held and not issued: no date, because the date alone would look like permission to sell.
      add(done ? t.cleanMilkIssuedAt : held ? null : t.withdrawalEndsAt, '🥛', title,
        [`${t.waitingDays?.milk} day waiting period after the last dose`, why].filter(Boolean).join(' · '),
        held ? (done ? 'warning' : 'future') : done ? 'good' : 'future', { future: !done, milkProof: t._id });
    }
  }

  if (firstAid) {
    add(firstAid.at ?? c.triage?.at(-1)?.answeredAt ?? c.openedAt, '🩹', `First aid sent${firstAid.title ? `: ${firstAid.title}` : ''}`,
      [firstAid.how === 'GENERAL' && 'Nothing specific fitted, so general care was sent', firstAid.source && `Source: ${firstAid.source}`].filter(Boolean).join(' · '),
      firstAid.how === 'GENERAL' ? 'warning' : 'info', { steps: firstAid.steps });
  }
  if (callback) {
    add(callback.askedAt, '📞', callback.askedCount > 1 ? `${callback.askedCount} vets asked to call the farmer` : 'Para-vet asked to call the farmer',
      callback.status === 'WAITING' ? 'Waiting for an answer' : '', callback.status === 'WAITING' ? 'warning' : 'neutral');
    if (callback.status === 'ACCEPTED') {
      add(callback.at, '✅', `${callback.by?.name ?? titleCase(callback.by?.role ?? 'para-vet')} will call the farmer`, '', 'good');
    } else if (callback.status === 'GAVE_UP') {
      add(callback.askedAt, '📵', 'No vet answered', callback.urgent ? 'Farmer told to call 1962' : 'Farmer told to see a vet within a day', 'critical');
    }
  }

  for (const ci of checkIns) {
    if (ci.kind === 'WAITING_END') continue; // shown with the treatment
    const name = KIND[ci.kind] ?? ci.kind;
    // Timed when it was skipped (updatedAt), not when it was due, so it sits in the right place.
    if (ci.actionTaken === 'SKIPPED_DEMO') { add(ci.updatedAt ?? ci.dueAt, '⏭️', `${name} check-in skipped`, 'Demo jump', 'neutral'); continue; }
    if (ci.actionTaken === 'CANCELLED_CASE_CLOSED') continue;
    if (!ci.sentAt) { add(ci.dueAt, '⏰', `${name} check-in scheduled`, 'Will be sent by WhatsApp', 'future', { future: true }); continue; }
    add(ci.sentAt, '⏰', `${name} check-in sent`, ci.retries ? 'Reminder sent once' : 'Better, same or worse?', 'info');
    if (ci.answer) {
      add(ci.answeredAt ?? ci.sentAt, '💬', `Farmer answered: ${ANSWER_TEXT[ci.answer] ?? ci.answer}`, ci.answerText && ci.answerText !== ci.answer ? `"${ci.answerText}"` : '',
        ci.answer === 'WORSE' ? 'critical' : ci.answer === 'SAME' || ci.answer === 'NO' ? 'warning' : 'good');
    }
    const act = ACTION_TEXT[ci.actionTaken];
    if (act) add(ci.answeredAt ?? ci.sentAt, act.icon, act.text, '', act.tone);
  }

  if (c.status === 'CLOSED' && c.outcome) {
    const [icon, title, tone] = OUTCOME[c.outcome] ?? ['🏁', 'Case closed', 'neutral'];
    add(c.closedAt, icon, title, '', tone);
  }

  // Past events in time order, then upcoming ones.
  const past = ev.filter((e) => !e.future).sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  const future = ev.filter((e) => e.future).sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  return { past, future: c.status === 'OPEN' ? future : future.filter((e) => e.milkProof) };
}

export default function CaseStory({ detail, compact = false }) {
  const { past, future } = buildStory(detail);
  const Item = ({ e }) => (
    <li className="relative pl-10">
      <span className={`absolute left-0 top-0.5 flex h-7 w-7 items-center justify-center rounded-full border text-sm ${TONE[e.tone]}`} aria-hidden>{e.icon}</span>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className={`font-semibold ${e.future ? 'text-slate-500' : 'text-slate-800'}`}>{e.title}</span>
        {e.verdict && <VerdictBadge verdict={e.verdict} />}
        {e.triage && <TriageBadge level={e.triage} />}
        <span className="text-xs text-slate-400">{e.at ? fmtDateTime(e.at) : ''}</span>
      </div>
      {e.body && <div className={`text-sm ${e.future ? 'text-slate-500' : 'text-slate-600'}`}>{e.body}</div>}
      {!compact && e.steps?.length > 0 && (
        <ol className="mt-1 list-decimal pl-5 text-sm text-slate-600">{e.steps.map((s) => <li key={s}>{s}</li>)}</ol>
      )}
      {!compact && e.reasons?.length > 0 && <div className="font-mono text-[11px] text-slate-400">{e.reasons.join(' · ')}</div>}
      {!compact && e.photoUrl && (
        <img src={e.photoUrl} alt="medicine label" className="mt-2 h-32 rounded-lg border object-cover" onError={(x) => { x.currentTarget.style.display = 'none'; }} />
      )}
      {e.milkProof && !e.future && <Link to={`/clean-milk/${e.milkProof}`} className="text-sm text-emerald-700 hover:underline">Open waiting-period record</Link>}
    </li>
  );
  return (
    <div>
      <ol className="relative space-y-4 before:absolute before:left-3.5 before:top-2 before:h-[calc(100%-1rem)] before:w-px before:bg-slate-200">
        {past.map((e, i) => <Item key={`p${i}`} e={e} />)}
      </ol>
      {future.length > 0 && (
        <>
          <div className="my-3 flex items-center gap-2 text-xs font-semibold text-slate-500">
            <span className="h-px flex-1 bg-slate-200" />Coming next<span className="h-px flex-1 bg-slate-200" />
          </div>
          <ol className="space-y-3">{future.map((e, i) => <Item key={`f${i}`} e={e} />)}</ol>
        </>
      )}
    </div>
  );
}
