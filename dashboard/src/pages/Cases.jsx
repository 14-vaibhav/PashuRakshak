import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { usePoll, fmtDate, titleCase } from '../api.js';
import { TriageBadge, flagText, VerdictBadge, StatusBadge, SampleTag, Loading } from '../components/ui.jsx';

export default function Cases() {
  const [params] = useSearchParams();
  const [village, setVillage] = useState(params.get('village') ?? '');
  const [status, setStatus] = useState('');
  const [attention, setAttention] = useState(params.get('attention') === '1');
  const qs = new URLSearchParams({ ...(attention && { attention: '1' }), ...(village && { village }), ...(status && { status }) }).toString();
  const { data: cases, error } = usePoll(`/api/cases${qs ? `?${qs}` : ''}`, 5000);
  const { data: villages } = usePoll('/api/villages');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Cases</h1>
          <p className="text-sm text-slate-500">Every medicine check, followed until the animal recovers.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
            <input type="checkbox" checked={attention} onChange={(e) => setAttention(e.target.checked)} /> Needs attention
          </label>
          <select value={village} onChange={(e) => setVillage(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
            <option value="">All villages</option>
            {villages?.map((v) => <option key={v.name}>{v.name}</option>)}
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
            <option value="">Open and closed</option>
            <option value="OPEN">Open</option>
            <option value="CLOSED">Closed</option>
          </select>
        </div>
      </div>

      {!cases ? <Loading error={error} /> : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Opened</th>
                <th className="px-4 py-3">Farmer</th>
                <th className="px-4 py-3">Village</th>
                <th className="px-4 py-3">Animal</th>
                <th className="px-4 py-3">Problem</th>
                <th className="px-4 py-3">Urgency</th>
                <th className="px-4 py-3">Medicine</th>
                <th className="px-4 py-3">Verdict</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {cases.length === 0 && (
                <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-500">{attention ? 'No case needs attention.' : <>No cases yet. Send a medicine photo on WhatsApp, or run <code>npm run seed</code>.</>}</td></tr>
              )}
              {cases.map((c) => (
                <tr key={c._id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 whitespace-nowrap">
                    <Link to={`/cases/${c._id}`} className="font-medium text-emerald-700 hover:underline">{fmtDate(c.openedAt)}</Link>
                    {c.isSample && <span className="ml-2"><SampleTag /></span>}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs">
                    {c.farmerPhone}
                    {c.farmerChannel !== 'whatsapp' && (
                      <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-amber-800" title="No smartphone: reached by SMS or voice call">
                        {c.farmerChannel === 'ivr' ? '📞 call' : '📟 basic phone'}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">{c.village ?? '—'}</td>
                  <td className="px-4 py-3">{titleCase(c.animal?.type)}</td>
                  <td className="px-4 py-3">{titleCase(c.signCategory)}</td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <TriageBadge level={c.triageLevel} />
                    {c.flags?.length > 0 && <span className="ml-1.5" title={c.flags.map(flagText).join('\n')} aria-label={c.flags.map(flagText).join(', ')}>⚑</span>}
                  </td>
                  <td className="px-4 py-3">{c.medicine ?? '—'}</td>
                  <td className="px-4 py-3"><VerdictBadge verdict={c.latestVerdict} /></td>
                  <td className="px-4 py-3"><StatusBadge status={c.status} outcome={c.outcome} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
