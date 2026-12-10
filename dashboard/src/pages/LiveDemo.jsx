// Split view for the stage: the farmer's WhatsApp chat (left) and the case it builds (right), both live.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { usePoll, titleCase } from '../api.js';
import { Card, StatusBadge, TriageBadge, SampleTag } from '../components/ui.jsx';
import CaseStory from '../components/CaseStory.jsx';
import DemoBar from '../components/DemoBar.jsx';

const time = (d) => new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

function Bubble({ m }) {
  const mine = m.direction === 'in'; // shown from the farmer's phone: their messages on the right
  const base = `max-w-[82%] rounded-2xl px-3 py-2 text-sm shadow-sm ${mine ? 'ml-auto rounded-br-sm bg-[#d9fdd3]' : 'rounded-bl-sm bg-white'}`;
  let body;
  if (m.kind === 'audio') {
    body = (
      <>
        <div className="flex items-center gap-2 font-medium text-emerald-800"><span aria-hidden>{mine ? '🎤' : '🔊'}</span> Voice note</div>
        {m.text && <div className="mt-0.5 italic text-slate-600">“{m.text}”</div>}
      </>
    );
  } else if (m.kind === 'sms' || m.kind === 'relayed' || m.kind === 'call' || m.kind === 'undelivered') {
    const tag = {
      sms: '📟 Sent as SMS (basic phone)',
      relayed: '🧑‍⚕️ Relayed through the para-vet (no SMS service yet)',
      call: '📞 Voice call placed',
      undelivered: '⚠️ Not delivered: no SMS service and no para-vet',
    }[m.kind];
    body = (
      <>
        <div className="mb-1 text-[11px] font-semibold text-slate-500">{tag}</div>
        <div className="whitespace-pre-wrap text-slate-800">{m.text}</div>
      </>
    );
  } else if (m.kind === 'image') {
    body = <div className="flex items-center gap-2"><span aria-hidden>📷</span> Photo of the medicine</div>;
  } else if (m.kind === 'location') {
    body = <div className="flex items-center gap-2"><span aria-hidden>📍</span> Location shared</div>;
  } else if (mine && m.options?.length) {
    body = <div className="font-medium">{m.options[0].title}</div>; // a tapped button or list row
  } else {
    body = <div className="whitespace-pre-wrap text-slate-800">{m.text}</div>;
  }
  return (
    <div>
      <div className={base}>
        {body}
        <div className="mt-0.5 text-right text-[10px] text-slate-400">{time(m.at)}</div>
      </div>
      {!mine && m.kind === 'buttons' && (
        <div className="mt-1 flex max-w-[82%] flex-col gap-1">
          {m.options.map((o) => (
            <div key={o.id} className="rounded-xl bg-white py-1.5 text-center text-sm font-medium text-sky-600 shadow-sm">{o.title}</div>
          ))}
        </div>
      )}
      {!mine && m.kind === 'list' && (
        <div className="mt-1 max-w-[82%] rounded-xl bg-white px-3 py-1.5 text-sm shadow-sm">
          <div className="text-center font-medium text-sky-600">☰ Choose</div>
          <div className="mt-1 text-xs text-slate-500">{m.options.map((o) => o.title).join(' · ')}</div>
        </div>
      )}
    </div>
  );
}

function Phone({ chat }) {
  const end = useRef(null);
  const count = chat?.messages.length ?? 0;
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [count]);
  const channel = chat?.farmer?.channel ?? 'whatsapp';
  const basicPhone = channel !== 'whatsapp';
  return (
    <div className="mx-auto w-full max-w-sm rounded-[2.2rem] border-[10px] border-slate-900 bg-slate-900 shadow-xl">
      <div className="overflow-hidden rounded-[1.5rem]">
        <div className={`flex items-center gap-3 px-4 py-3 text-white ${basicPhone ? 'bg-slate-700' : 'bg-[#075e54]'}`}>
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/20 text-lg" aria-hidden>{basicPhone ? '📟' : '🐄'}</div>
          <div>
            <div className="text-sm font-semibold">{basicPhone ? (channel === 'ivr' ? 'Voice calls + SMS' : 'SMS on a basic phone') : 'PashuRakshak'}</div>
            <div className="text-[11px] text-emerald-100">{chat?.farmer?.role ?? 'farmer'} {chat?.farmer?.phone ?? ''}{basicPhone ? ' · no smartphone' : ' · WhatsApp'}</div>
          </div>
        </div>
        <div className={`h-[560px] space-y-2 overflow-y-auto px-3 py-3 ${basicPhone ? 'bg-slate-100' : 'bg-[#efeae2]'}`}>
          {!chat && <p className="pt-20 text-center text-sm text-slate-500">Waiting for a farmer to message…</p>}
          {chat?.messages.map((m) => <Bubble key={m._id} m={m} />)}
          <div ref={end} />
        </div>
      </div>
    </div>
  );
}

export default function LiveDemo({ demoMode }) {
  const { data: chats } = usePoll('/api/chats', 3000);
  const [picked, setPicked] = useState('');
  const farmerId = picked || (chats?.find((c) => c.role === 'farmer') ?? chats?.[0])?.farmerId || null; // default: the most recent farmer
  const { data: chat } = usePoll(farmerId ? `/api/chats/${farmerId}` : null, 2000);
  const caseId = chat?.latestCaseId;
  const { data: detail, reload } = usePoll(caseId ? `/api/cases/${caseId}` : null, 2000);
  const showDetail = detail && String(detail.case._id) === String(caseId);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Live demo</h1>
          <p className="text-sm text-slate-500">What the farmer sees on their phone (WhatsApp, or SMS on a basic phone), and the case it creates, side by side. Updates every 2 seconds.</p>
        </div>
        <select
          value={farmerId ?? ''}
          onChange={(e) => setPicked(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          disabled={!chats?.length}
        >
          {!chats?.length && <option value="">No conversations yet</option>}
          {chats?.map((c) => (
            <option key={c.farmerId} value={c.farmerId}>{c.role === 'farmer' ? 'Farmer' : titleCase(c.role)} {c.phone} · {c.village ?? 'no village'} · {c.messages} messages</option>
          ))}
        </select>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[400px_1fr]">
        <Phone chat={chat} />
        <div className="space-y-4">
          {!showDetail ? (
            <Card><p className="text-sm text-slate-500">The case appears here as soon as the farmer sends a medicine photo or describes the problem.</p></Card>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-xl font-bold text-slate-900">
                  {titleCase(detail.animal?.type)} · {titleCase(detail.case.signCategory)}
                  <StatusBadge status={detail.case.status} outcome={detail.case.outcome} />
                  {detail.case.triageLevel && <TriageBadge level={detail.case.triageLevel} />}
                  {detail.case.isSample && <SampleTag />}
                </h2>
                <Link to={`/cases/${detail.case._id}`} className="text-sm font-medium text-emerald-700 hover:underline">Full case →</Link>
              </div>
              {demoMode && (
                <DemoBar
                  caseId={detail.case._id}
                  open={detail.case.status === 'OPEN'}
                  hasMilk={detail.treatments.some((t) => t.withdrawalEndsAt)}
                  onDone={reload}
                />
              )}
              <Card title="What happened"><CaseStory detail={detail} compact /></Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
