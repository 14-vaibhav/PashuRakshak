import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Ban, BellOff, CalendarX, ChevronRight, CircleCheck, CircleHelp, Flag, HeartPulse, Hourglass, MessageCircle, Milk,
  PhoneCall, PhoneOff, Siren, Stethoscope, TriangleAlert,
} from 'lucide-react';
import { usePoll, timeAgo, titleCase } from '../api.js';
import { AnimalIcon, Card, CountUp, Loading, PageHeader, SampleTag, Segmented, TRIAGE, VerdictBadge } from '../components/ui.jsx';
import { StatTile, BarList, DailyColumns, STATUS, SERIES } from '../components/charts.jsx';
import { RisingCard } from '../components/RisingAlerts.jsx';

// Verdicts and outcomes are states, so they use the status colours, each paired with an icon and a word.
const VERDICT_ROWS = [
  ['SAFE', 'Allowed for the animal', STATUS.good, CircleCheck],
  ['BANNED', 'Banned for animals', STATUS.critical, Ban],
  ['EXPIRED', 'Expired', STATUS.serious, CalendarX],
  ['WRONG_ANIMAL', 'Wrong animal', STATUS.warning, TriangleAlert],
  ['NOT_IN_LIST', 'Not in vet-checked list', STATUS.neutral, CircleHelp],
];
const OUTCOME_ROWS = [
  ['RECOVERED', 'Recovered', STATUS.good, CircleCheck],
  ['REFERRED', 'Referred to a vet', STATUS.warning, Stethoscope],
  ['ESCALATED', 'Escalated: call 1962', STATUS.critical, Siren],
  ['NO_RESPONSE', 'No response', STATUS.neutral, BellOff],
];
const TRIAGE_COLOR = { RED: STATUS.critical, AMBER: STATUS.warning, GREEN: STATUS.good };

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

/** The first thing to look at: what the bot caught, and every verdict as one clickable bar. */
function MedicineHero({ s, open }) {
  const total = s.medicinesChecked;
  return (
    <section className="animate-rise flex flex-col justify-between overflow-hidden rounded-2xl on-dark bg-emerald-900 text-white shadow-card lg:col-span-2">
      <div className="flex flex-wrap items-end gap-x-12 gap-y-4 p-7">
        <div>
          <div className="font-display text-6xl font-bold leading-none"><CountUp value={total} /></div>
          <div className="mt-2 text-sm text-emerald-100">medicines checked</div>
        </div>
        <div>
          <div className="font-display text-6xl font-bold leading-none text-marigold"><CountUp value={s.unsafeCaught} /></div>
          <div className="mt-2 text-sm text-emerald-100">banned, expired or wrong for the animal</div>
        </div>
      </div>
      <div className="m-2 rounded-xl bg-surface p-5 text-slate-800">
        {total === 0 ? <p className="text-sm text-slate-500">The results appear here after the first medicine is checked.</p> : (
          <>
            <div className="flex h-8 gap-0.5 overflow-hidden rounded-lg">
              {VERDICT_ROWS.filter(([k]) => s.verdicts[k]).map(([k, label, color]) => (
                <button key={k} disabled={!open} onClick={() => open(`verdict=${k}`)} title={`${label}: ${s.verdicts[k]} of ${total}`} aria-label={`${label}: ${s.verdicts[k]} of ${total}`}
                  className="h-full transition-[flex,filter] duration-300 enabled:hover:brightness-90" style={{ flex: s.verdicts[k], background: color }} />
              ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-1">
              {VERDICT_ROWS.map(([k, label, color, Icon]) => (
                <button key={k} disabled={!open || !s.verdicts[k]} onClick={() => open(`verdict=${k}`)}
                  className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-[13px] text-slate-600 enabled:hover:bg-slate-100 disabled:cursor-default">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} aria-hidden /><Icon size={14} aria-hidden />{label}
                  <strong className="tabular-nums text-slate-900">{s.verdicts[k]}</strong>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/** What someone should act on now. */
function ToDo({ s, open }) {
  const items = [
    s.needsAttention > 0 && { icon: Flag, tone: 'bg-red-50 text-red-700', n: s.needsAttention, text: s.needsAttention === 1 ? 'case needs a person to look' : 'cases need a person to look', to: open && '/cases?attention=1' },
    s.alertsLast7Days > 0 && { icon: TriangleAlert, tone: 'bg-red-50 text-red-700', n: s.alertsLast7Days, text: s.alertsLast7Days === 1 ? 'possible outbreak this week' : 'possible outbreaks this week', to: '/map' },
    s.callbacks.waiting > 0 && { icon: PhoneCall, tone: 'bg-amber-50 text-amber-800', n: s.callbacks.waiting, text: s.callbacks.waiting === 1 ? 'farmer waiting for a vet to call' : 'farmers waiting for a vet to call', to: open && '/cases?callback=WAITING' },
    s.milk.waitingNow > 0 && { icon: Milk, tone: 'bg-sky-50 text-sky-800', n: s.milk.waitingNow, text: s.milk.waitingNow === 1 ? 'animal whose milk must wait' : 'animals whose milk must wait' },
    s.cases.open > 0 && { icon: HeartPulse, tone: 'bg-emerald-50 text-emerald-700', n: s.cases.open, text: s.cases.open === 1 ? 'open case being followed' : 'open cases being followed', to: open && '/cases?status=OPEN' },
  ].filter(Boolean);
  return (
    <section className="panel animate-rise p-5 [animation-delay:60ms]">
      <h2 className="text-base font-semibold text-slate-900">Right now</h2>
      {items.length === 0 && <p className="mt-3 text-sm text-slate-500">Nothing is waiting. New cases appear here as they arrive.</p>}
      <ul className="-mx-2 mt-2">
        {items.map(({ icon: Icon, tone, n, text, to }) => {
          const row = (
            <>
              <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${tone}`}><Icon size={18} aria-hidden /></span>
              <span className="flex-1 text-sm text-slate-700"><strong className="font-display text-lg text-slate-900">{n}</strong> {text}</span>
              {to && <ChevronRight size={17} className="text-slate-400" aria-hidden />}
            </>
          );
          const style = 'flex items-center gap-3 rounded-xl px-2 py-2';
          return <li key={text}>{to ? <Link to={to} className={`${style} hover:bg-slate-50`}>{row}</Link> : <div className={style}>{row}</div>}</li>;
        })}
      </ul>
    </section>
  );
}

function LatestCases() {
  const { data } = usePoll('/api/cases', 8000);
  return (
    <Card title="Latest cases" right={<Link to="/cases" className="text-sm font-semibold text-emerald-700 hover:underline">All cases</Link>}>
      {!data && <div className="skeleton h-48" />}
      {data?.length === 0 && <p className="text-sm text-slate-500">No cases yet. The first one appears here when a farmer writes on WhatsApp.</p>}
      <ul className="-mx-2 -my-1">
        {data?.slice(0, 5).map((c) => (
          <li key={c._id}>
            <Link to={`/cases/${c._id}`} className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-slate-50">
              <AnimalIcon type={c.animal?.type} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-slate-800">{titleCase(c.animal?.type)} · {titleCase(c.signCategory)}</span>
                <span className="flex items-center gap-1.5 text-xs text-slate-500"><span className="truncate">{c.village ?? 'No village'} · {timeAgo(c.openedAt)}</span>{c.isSample && <SampleTag />}</span>
              </span>
              <VerdictBadge verdict={c.latestVerdict} />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function Overview({ user, canOpenCases = false }) {
  const [days, setDays] = useState(30);
  const navigate = useNavigate();
  const { data: s, error } = usePoll(`/api/stats?days=${days}`, 10000);
  if (!s) return <Loading error={error} />;
  const pct = (x) => (x === null ? '—' : `${Math.round(x * 100)}%`);
  // The department sees numbers only, so nothing on this page opens a case for them.
  const open = canOpenCases ? (query) => navigate(`/cases?${query}`) : null;
  const go = (query) => (open ? () => open(query) : undefined);
  const to = (query) => (open ? `/cases?${query}` : undefined);

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${greeting()}, ${user.name || user.username}`}
        right={s.includesSample && <span className="rounded-lg bg-violet-100 px-3 py-1.5 text-sm font-semibold text-violet-800">Includes {s.sampleCases} sample cases</span>}
      >
        {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}
      </PageHeader>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <MedicineHero s={s} open={open} />
        <ToDo s={s} open={open} />
      </div>

      <div className="grid grid-cols-2 gap-5 xl:grid-cols-4">
        <StatTile icon={HeartPulse} label="Animals recovered" tone="good" value={s.outcomes.RECOVERED} detail={`of ${s.cases.closed} closed cases`} to={to('outcome=RECOVERED')} />
        <StatTile icon={Stethoscope} label="Sent to a vet" tone="warning" value={s.sentToVet} detail={`${s.outcomes.REFERRED} referred, ${s.outcomes.ESCALATED} through 1962`} to={to('outcome=VET')} />
        <StatTile icon={Milk} label="Milk records issued" value={s.milk.proofsIssued} detail="waiting period completed" />
        <StatTile icon={MessageCircle} label="Check-in replies" value={pct(s.checkIns.replyRate)} detail={`${s.checkIns.answered} of ${s.checkIns.sent} answered`} />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card
          title="Cases opened per day"
          className="lg:col-span-2"
          right={<Segmented label="Days shown" value={days} onChange={setDays} options={[[7, '7 days'], [30, '30 days'], [90, '90 days']]} />}
        >
          <DailyColumns data={s.perDay.map((d) => ({ date: d.date, value: d.cases }))} label="cases" onPick={open ? (date) => open(`date=${date}`) : undefined} />
        </Card>
        {canOpenCases ? <LatestCases /> : <Problems s={s} go={go} />}
      </div>

      <RisingCard />

      <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-5">
        <Card title="How urgent cases were">
          <BarList emptyText="No symptom questions answered yet." rows={['RED', 'AMBER', 'GREEN'].map((k) => ({ key: k, label: TRIAGE[k].label, icon: TRIAGE[k].icon, color: TRIAGE_COLOR[k], value: s.triage[k], onClick: go(`triage=${k}`) }))} />
          <p className="mt-3 text-xs text-slate-500">From the symptom questions. First aid sent for {s.firstAidSent} cases.</p>
        </Card>
        <Card title="Vet call-backs">
          <BarList
            emptyText="No call-backs asked for yet."
            rows={[
              { key: 'ACCEPTED', label: 'A vet agreed to call', icon: PhoneCall, color: STATUS.good, value: s.callbacks.accepted, onClick: go('callback=ACCEPTED') },
              { key: 'WAITING', label: 'Waiting for an answer', icon: Hourglass, color: STATUS.warning, value: s.callbacks.waiting, onClick: go('callback=WAITING') },
              { key: 'GAVE_UP', label: 'No vet answered', icon: PhoneOff, color: STATUS.critical, value: s.callbacks.gaveUp, onClick: go('callback=GAVE_UP') },
            ]}
          />
        </Card>
        </div>
        <div className="space-y-5">
        <Card title="How cases ended">
          <BarList
            rows={[
              ...OUTCOME_ROWS.map(([k, label, color, icon]) => ({ key: k, label, color, icon, value: s.outcomes[k], onClick: go(`outcome=${k}`) })),
              { key: 'OPEN', label: 'Still being followed', color: SERIES, icon: Hourglass, value: s.cases.open, onClick: go('status=OPEN') },
            ]}
          />
        </Card>
        <Card title="Villages" right={<Link to="/map" className="text-sm font-semibold text-emerald-700 hover:underline">Open map</Link>}>
          <ul className="-my-2 divide-y divide-slate-100">
            {s.villages.map((v) => (
              <li key={v.name}>
                <Link to={`/map?village=${encodeURIComponent(v.name)}`} className="group flex items-center gap-4 py-2.5 text-sm">
                  <span className="w-24 truncate font-semibold text-slate-800 group-hover:text-emerald-700">{v.name}</span>
                  <span className="h-2 flex-1 rounded-full bg-slate-100"><span className="block h-2 rounded-full" style={{ width: `${(v.total / s.villages[0].total) * 100}%`, background: SERIES }} /></span>
                  <span className="w-28 text-right tabular-nums text-slate-600"><strong className="text-slate-900">{v.total}</strong> cases, {v.open} open</span>
                  <ChevronRight size={16} className="text-slate-400" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        </div>
        {canOpenCases && <Problems s={s} go={go} />}
      </div>
      <p className="text-xs text-slate-500">Verdicts come from the medicine list, never from AI. PashuRakshak never names a disease.</p>
    </div>
  );
}

function Problems({ s, go }) {
  return (
    <Card title="Problems reported">
      <BarList rows={s.signs.map((x) => ({ key: x.sign, label: titleCase(x.sign), color: SERIES, value: x.n, onClick: go(`sign=${x.sign}`) }))} />
    </Card>
  );
}
