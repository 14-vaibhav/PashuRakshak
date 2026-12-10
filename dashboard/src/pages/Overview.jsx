import { Link } from 'react-router-dom';
import { usePoll, titleCase } from '../api.js';
import { Card, Loading, TRIAGE } from '../components/ui.jsx';
import { StatTile, BarList, DailyColumns, STATUS, SERIES } from '../components/charts.jsx';
import { RisingCard } from '../components/RisingAlerts.jsx';

// Verdicts and outcomes are states, so they use the status colours, each paired with an icon and a word.
const VERDICT_ROWS = [
  ['SAFE', 'Safe for the animal', STATUS.good, '✅'],
  ['BANNED', 'Banned for animals', STATUS.critical, '⛔'],
  ['EXPIRED', 'Expired', STATUS.serious, '⌛'],
  ['WRONG_ANIMAL', 'Wrong animal', STATUS.warning, '⚠️'],
  ['NOT_IN_LIST', 'Not in vet-checked list', STATUS.neutral, '❔'],
];
const OUTCOME_ROWS = [
  ['RECOVERED', 'Recovered', STATUS.good, '✅'],
  ['REFERRED', 'Referred to a vet', STATUS.warning, '🩺'],
  ['ESCALATED', 'Escalated: call 1962', STATUS.critical, '🚨'],
  ['NO_RESPONSE', 'No response', STATUS.neutral, '🔕'],
];

const TRIAGE_COLOR = { RED: STATUS.critical, AMBER: STATUS.warning, GREEN: STATUS.good };

export default function Overview({ canOpenCases = false }) {
  const { data: s, error } = usePoll('/api/stats?days=30', 10000);
  if (!s) return <Loading error={error} />;
  const pct = (x) => (x === null ? '—' : `${Math.round(x * 100)}%`);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Impact</h1>
          <p className="text-sm text-slate-500">What PashuRakshak has checked, caught and followed up. Updates every 10 seconds.</p>
        </div>
        {s.includesSample && (
          <span className="rounded-lg bg-violet-100 px-3 py-1.5 text-sm font-semibold text-violet-800">
            Includes {s.sampleCases} sample cases
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatTile icon="💊" label="Medicines checked" value={s.medicinesChecked} detail={`${s.cases.total} cases, ${s.cases.open} open`} />
        <StatTile icon="⛔" label="Unsafe caught" tone="critical" value={s.unsafeCaught}
          detail={`${s.verdicts.BANNED} banned · ${s.verdicts.EXPIRED} expired · ${s.verdicts.WRONG_ANIMAL} wrong animal`} />
        <StatTile icon="✅" label="Recovered" tone="good" value={s.outcomes.RECOVERED} detail="followed to recovery" />
        <StatTile icon="🩺" label="Sent to a vet" tone="warning" value={s.sentToVet}
          detail={`${s.outcomes.REFERRED} referred · ${s.outcomes.ESCALATED} via 1962`} />
        <StatTile icon="🥛" label="Clean-milk proofs" value={s.milk.proofsIssued} detail={`${s.milk.waitingNow} animals waiting now`} />
        <StatTile icon="💬" label="Check-in replies" value={pct(s.checkIns.replyRate)} detail={`${s.checkIns.answered} of ${s.checkIns.sent} answered`} />
      </div>

      <RisingCard />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title={`Cases opened per day · last ${s.days} days`} className="lg:col-span-2">
          <DailyColumns data={s.perDay.map((d) => ({ date: d.date, value: d.cases }))} label="cases" />
        </Card>
        <Card title="Medicine verdicts">
          <BarList rows={VERDICT_ROWS.map(([k, label, color, icon]) => ({ key: k, label, color, icon, value: s.verdicts[k] }))} />
          <p className="mt-3 text-xs text-slate-500">Every verdict comes from the vet-checked medicine list, never from AI.</p>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="How urgent cases were">
          <BarList rows={['RED', 'AMBER', 'GREEN'].map((k) => ({ key: k, label: TRIAGE[k].label, icon: TRIAGE[k].icon, color: TRIAGE_COLOR[k], value: s.triage[k] }))} />
          <p className="mt-3 text-xs text-slate-500">From the symptom questions. First aid sent for {s.firstAidSent} cases.</p>
        </Card>
        <Card title="Vet call-backs">
          <BarList
            rows={[
              { key: 'ACCEPTED', label: 'A vet agreed to call', icon: '📞', color: STATUS.good, value: s.callbacks.accepted },
              { key: 'WAITING', label: 'Waiting for an answer', icon: '⏳', color: STATUS.warning, value: s.callbacks.waiting },
              { key: 'GAVE_UP', label: 'No vet answered', icon: '📵', color: STATUS.critical, value: s.callbacks.gaveUp },
            ]}
          />
        </Card>
        <Card title="Needs attention" right={canOpenCases && <Link to="/cases?attention=1" className="text-xs font-medium text-emerald-700 hover:underline">Open cases →</Link>}>
          <div className="text-3xl font-bold tabular-nums text-slate-900">{s.needsAttention}</div>
          <p className="mt-1 text-xs text-slate-500">Cases in the last 14 days where no vet answered, or no first-aid advice fitted the problem.</p>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="How cases ended">
          <BarList
            rows={[
              ...OUTCOME_ROWS.map(([k, label, color, icon]) => ({ key: k, label, color, icon, value: s.outcomes[k] })),
              { key: 'OPEN', label: 'Still being followed', color: SERIES, icon: '⏳', value: s.cases.open },
            ]}
          />
        </Card>
        <Card title="Problems reported">
          <BarList rows={s.signs.map((x) => ({ key: x.sign, label: titleCase(x.sign), color: SERIES, value: x.n }))} />
          <p className="mt-3 text-xs text-slate-500">Problem types only. PashuRakshak never names a disease.</p>
        </Card>
        <Card title="Villages" right={<Link to="/map" className="text-xs font-medium text-emerald-700 hover:underline">Open map →</Link>}>
          <table className="w-full text-sm">
            <thead className="text-xs uppercase text-slate-500">
              <tr><th className="pb-2 text-left">Village</th><th className="pb-2 text-right">Open</th><th className="pb-2 text-right">All cases</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {s.villages.map((v) => (
                <tr key={v.name}>
                  <td className="py-1.5"><Link to={`/map?village=${encodeURIComponent(v.name)}`} className="font-medium text-slate-800 hover:text-emerald-700">{v.name}</Link></td>
                  <td className="py-1.5 text-right tabular-nums">{v.open}</td>
                  <td className="py-1.5 text-right tabular-nums text-slate-500">{v.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-slate-500">
            {s.alertsLast7Days ? `⚠️ ${s.alertsLast7Days} possible-outbreak alert${s.alertsLast7Days > 1 ? 's' : ''} in the last 7 days` : 'No alerts in the last 7 days'}
          </p>
        </Card>
      </div>
    </div>
  );
}
