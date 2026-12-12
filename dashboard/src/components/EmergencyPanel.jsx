// How fast an emergency was handled, from the times the server recorded (Case.escalation).
// Nothing is estimated: a step with no recorded time says so.
import { BellRing, CircleAlert, HeartPulse, MessageCircle, Siren, UserRoundCheck } from 'lucide-react';
import { useT } from '../i18n.js';

const clock = (d) => new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** "4 seconds" / "2 min 5 s" after the farmer's message. */
function useAfter() {
  const t = useT();
  return (from, to) => {
    const s = Math.max(0, Math.round((new Date(to) - new Date(from)) / 1000));
    return s < 60 ? t('{n} s later', { n: s }) : t('{m} min {s} s later', { m: Math.floor(s / 60), s: s % 60 });
  };
}

export function seconds(from, to) {
  return Math.max(0, Math.round((new Date(to) - new Date(from)) / 1000));
}

export default function EmergencyPanel({ c, firstAidAt }) {
  const t = useT();
  const after = useAfter();
  const e = c.escalation;
  if (!e?.farmerToldAt) return null;
  const start = e.reportedAt;
  // First aid counts here only when it went out for this emergency (not hours earlier in the chat).
  const aid = firstAidAt && start && new Date(firstAidAt) >= new Date(new Date(start).getTime() - 1000) ? firstAidAt : null;
  const total = start ? seconds(start, e.farmerToldAt) : null;

  const steps = [
    { icon: MessageCircle, title: t('Farmer reported a danger sign'), at: start, detail: start ? clock(start) : t('Time not recorded') },
    aid && { icon: HeartPulse, title: t('First aid sent'), at: aid, detail: after(start, aid) },
    { icon: Siren, title: t('Told to call 1962'), at: e.farmerToldAt, detail: start ? after(start, e.farmerToldAt) : clock(e.farmerToldAt) },
    e.paravetToldAt
      ? { icon: UserRoundCheck, title: t('Para-vet told'), at: e.paravetToldAt, detail: start ? after(start, e.paravetToldAt) : clock(e.paravetToldAt) }
      : { icon: CircleAlert, title: t('No para-vet could be reached'), warn: true, detail: t('The farmer was told to call 1962 directly') },
  ].filter(Boolean);

  return (
    <section aria-label={t('Emergency handled')} className="animate-rise overflow-hidden rounded-2xl border border-red-200 bg-red-50">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 pt-4">
        <span className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-red-700"><BellRing size={17} aria-hidden />{t('Emergency handled')}</span>
        {total === 0 && <span className="text-sm font-semibold text-red-800">{t('Help went out in under a second')}</span>}
        {total > 0 && (
          <span className="text-sm text-red-800">
            {t('Help went out in')} <strong className="font-display text-3xl font-bold tabular-nums text-red-700">{total}</strong> {t(total === 1 ? 'second' : 'seconds')}
          </span>
        )}
      </div>
      <ol className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((s, i) => (
          <li key={s.title} className="relative flex items-start gap-3">
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${s.warn ? 'bg-amber-100 text-amber-800' : 'bg-[#b42323] text-white'}`}>
              <s.icon size={17} aria-hidden />
            </span>
            <span className="min-w-0 leading-tight">
              <span className="block text-sm font-semibold text-slate-900">{i + 1}. {s.title}</span>
              <span className="block text-xs tabular-nums text-slate-600">{s.detail}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
