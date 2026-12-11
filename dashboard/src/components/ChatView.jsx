// The case's WhatsApp conversation, drawn like a phone screen: the bot on the left, the farmer on the right.
// Admins only (the server's rule: chats hold what farmers wrote). Phone numbers arrive masked.
import { useEffect, useRef } from 'react';
import { Check, Image, List, MapPin, MessageSquareWarning, Mic, Smartphone, Volume2 } from 'lucide-react';
import { useT } from '../i18n.js';

const time = (d) => new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
const day = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
// "Call 1962" and the like: an emergency message gets a red edge so it stands out.
const isEmergency = (m) => m.direction === 'out' && /1962/.test(m.text ?? '');

function Tag({ icon: Icon, children }) {
  return <span className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-slate-500"><Icon size={13} aria-hidden />{children}</span>;
}

function Bubble({ m }) {
  const t = useT();
  const mine = m.direction === 'in'; // the farmer's side
  const tapped = mine && ['button', 'list'].includes(m.kind);
  const body = (
    <>
      {m.kind === 'image' && <Tag icon={Image}>{t('Photo')}</Tag>}
      {m.kind === 'audio' && <Tag icon={mine ? Mic : Volume2}>{t('Voice note')}</Tag>}
      {m.kind === 'location' && <Tag icon={MapPin}>{t('Location')}</Tag>}
      {m.kind === 'sms' && <Tag icon={Smartphone}>SMS</Tag>}
      {m.kind === 'undelivered' && <Tag icon={MessageSquareWarning}>{t('Not delivered')}</Tag>}
      {m.kind === 'relayed' && <Tag icon={Smartphone}>{t('Sent through the para-vet')}</Tag>}
      {m.kind === 'list' && !mine && <Tag icon={List}>{t('Menu')}</Tag>}
      {m.text && <p className={`whitespace-pre-wrap break-words ${m.kind === 'audio' ? 'italic' : ''}`}>{m.kind === 'audio' ? `“${m.text}”` : m.text}</p>}
      {!m.text && m.kind === 'image' && <p className="text-slate-500">{t('Medicine label')}</p>}
      {!m.text && m.kind === 'audio' && <p className="text-slate-500">{t('Nothing was heard')}</p>}
      {!mine && m.options?.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {m.options.map((o) => <span key={o.id} className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-semibold text-slate-600">{o.title}</span>)}
        </div>
      )}
    </>
  );
  return (
    <li className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm shadow-sm ${mine ? 'rounded-br-md bg-emerald-100 text-slate-900' : 'rounded-bl-md bg-surface text-slate-800'}
        ${isEmergency(m) ? 'border-l-4 border-red-600' : ''}`}>
        {tapped ? <p className="flex items-center gap-1.5 font-semibold">{m.text ?? m.options?.[0]?.title}<Check size={15} className="text-emerald-700" aria-label={t('Tapped')} /></p> : body}
        <span className="mt-1 block text-right text-[11px] tabular-nums text-slate-500">{time(m.at)}</span>
      </div>
    </li>
  );
}

/** chat: the /api/chats/:farmerId answer (polled by the case page), openedAt: when the case opened. */
export default function ChatView({ chat, error, openedAt, isSample }) {
  const t = useT();
  const box = useRef(null);
  const count = chat?.messages?.length ?? 0;
  const first = useRef(true);
  // Keep the newest message in view, unless someone has scrolled up to read.
  useEffect(() => {
    const el = box.current;
    if (!el || !count) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (first.current || nearBottom) el.scrollTo({ top: el.scrollHeight, behavior: first.current ? 'auto' : 'smooth' });
    first.current = false;
  }, [count]);

  if (isSample) return <p className="py-10 text-center text-sm text-slate-500">{t('Sample case: no chat. Real cases show the WhatsApp conversation here.')}</p>;
  if (error && !chat) return <p className="py-10 text-center text-sm text-slate-500">{t('The chat could not load.')} {error.message}</p>;
  if (!chat) return <div className="skeleton h-80" />;

  // A line where the case opened, and one at the start of each new day.
  const opened = openedAt ? new Date(openedAt) : null;
  let markedOpen = false;
  let lastDay = null;
  const rows = [];
  for (const m of chat.messages) {
    if (opened && !markedOpen && new Date(m.at) >= opened) {
      markedOpen = true;
      rows.push(<li key="opened" className="my-2 text-center"><span className="rounded-full bg-sky-100 px-3 py-1 text-xs font-semibold text-sky-900">{t('Case opened')} · {day(opened)} {time(opened)}</span></li>);
    } else if (day(m.at) !== lastDay) {
      rows.push(<li key={`d${m._id}`} className="my-2 text-center"><span className="rounded-full bg-slate-200 px-3 py-1 text-xs font-semibold text-slate-600">{day(m.at)}</span></li>);
    }
    lastDay = day(m.at);
    rows.push(<Bubble key={m._id} m={m} />);
  }

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200">
      <div className="flex items-center gap-3 border-b border-slate-200 bg-surface px-4 py-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-100 text-lg" aria-hidden>🧑‍🌾</span>
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block text-sm font-semibold text-slate-900">{t('Farmer')} {chat.farmer?.phone}</span>
          <span className="block text-xs text-slate-500">{chat.farmer?.village ?? '—'} · WhatsApp</span>
        </span>
        <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" aria-hidden />{t('Live')}
        </span>
      </div>
      <ul ref={box} aria-label={t('WhatsApp chat')} aria-live="polite" className="max-h-[560px] min-h-64 space-y-2 overflow-y-auto bg-slate-100 p-4">
        {count === 0 ? <li className="py-10 text-center text-sm text-slate-500">{t('No messages yet.')}</li> : rows}
      </ul>
      <p className="border-t border-slate-200 bg-surface px-4 py-2 text-xs text-slate-500">
        {t('Voice notes show the words that were spoken. The medicine photo is in the box on the right.')}
      </p>
    </div>
  );
}
