// Demo controls for one case (only shown when DEMO_MODE=true on the server).
import { useState } from 'react';
import { postJson } from '../api.js';

export default function DemoBar({ caseId, open, hasMilk, onDone }) {
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const run = async (day) => {
    setBusy(day);
    setMsg(null);
    try {
      const r = await postJson(`/demo/advance/${caseId}?day=${day}`);
      setMsg({ ok: true, text: `Ran ${r.ran}. Check the phone.` });
      onDone?.();
    } catch (e) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(null);
    }
  };
  const btn = 'rounded-lg px-3 py-1.5 text-sm font-semibold shadow-sm disabled:opacity-40';
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-violet-300 bg-violet-50 px-4 py-3">
      <span className="mr-1 text-xs font-bold uppercase tracking-wide text-violet-700">Demo</span>
      {[1, 3, 7].map((d) => (
        <button key={d} disabled={!open || busy} onClick={() => run(d)} className={`${btn} bg-violet-600 text-white hover:bg-violet-700`}>
          {busy === d ? '…' : `Jump to day ${d}`}
        </button>
      ))}
      <button disabled={!hasMilk || busy} onClick={() => run('milk')} className={`${btn} bg-white text-violet-700 ring-1 ring-violet-300 hover:bg-violet-100`}>
        End milk waiting period
      </button>
      {msg && <span className={`text-sm ${msg.ok ? 'text-violet-800' : 'text-red-700'}`}>{msg.text}</span>}
    </div>
  );
}
