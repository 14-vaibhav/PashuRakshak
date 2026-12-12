import { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowUpRight, BookOpen, ChevronDown, ChevronUp, Flag, Phone, Search, X } from 'lucide-react';
import { usePoll, fmtDate, fmtDateTime, timeAgo, titleCase, downloadCsv, todayIst } from '../api.js';
import { useT } from '../i18n.js';
import { AnimalIcon, PageHeader, TriageBadge, flagText, VerdictBadge, StatusBadge, SampleTag, Loading, DownloadMenu } from '../components/ui.jsx';
import { downloadPdf } from '../pdf.js';
import { Overlay } from '../components/Shell.jsx';
import CaseStory from '../components/CaseStory.jsx';

const FILTER_KEYS = ['status', 'attention', 'village', 'verdict', 'outcome', 'sign', 'triage', 'callback', 'date', 'q'];
const VERDICT_WORD = { SAFE: 'Allowed', BANNED: 'Banned', EXPIRED: 'Expired', WRONG_ANIMAL: 'Wrong animal', NOT_IN_LIST: 'Not in list' };
const TRIAGE_WORD = { RED: 'Urgent', AMBER: 'See a vet soon', GREEN: 'Home care' };
const CALLBACK_WORD = { ACCEPTED: 'a vet agreed', WAITING: 'waiting', GAVE_UP: 'no vet answered' };
const istDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });

// Columns hidden on phones (their badges show under the case name instead).
const WIDE_ONLY = new Set(['triage', 'medicine', 'verdict', 'status', 'opened']);
const cellClass = (k, base = 'px-4 py-3') => (WIDE_ONLY.has(k) ? `${base} hidden md:table-cell` : base);
const COLUMNS = [
  ['animal', 'Case', (c) => c.animal?.type ?? ''],
  ['village', 'Village', (c) => c.village ?? ''],
  ['triage', 'Urgency', (c) => ({ RED: 0, AMBER: 1, GREEN: 2 }[c.triageLevel] ?? 3)],
  ['medicine', 'Medicine', (c) => c.medicine ?? ''],
  ['verdict', 'Result', (c) => c.latestVerdict ?? ''],
  ['status', 'Status', (c) => `${c.status}${c.outcome ?? ''}`],
  ['opened', 'Opened', (c) => -new Date(c.openedAt)],
];

/** A case in a side panel, so you can go through the list without leaving it. */
function CasePanel({ id, onClose }) {
  const t = useT();
  const { data, error } = usePoll(`/api/cases/${id}`, 3000);
  const ready = data && String(data.case._id) === String(id);
  return (
    <Overlay onClose={onClose} className="justify-end">
      <aside role="dialog" aria-modal="true" aria-label="Case" className="flex h-full w-full max-w-xl animate-slide flex-col bg-surface shadow-lift">
        <header className="flex items-center gap-3 border-b border-slate-200 p-5">
          {ready && <AnimalIcon type={data.animal?.type} className="h-12 w-12 text-2xl" />}
          <div className="min-w-0 flex-1">
            {ready && (
              <>
                <h2 className="truncate text-xl font-bold text-slate-900">{t(titleCase(data.animal?.type))} · {t(titleCase(data.case.signCategory))}</h2>
                <p className="text-sm text-slate-500">{data.case.village ?? t('No village')} · {t('Farmer')} {data.farmer?.phone}</p>
              </>
            )}
          </div>
          <button onClick={onClose} autoFocus aria-label={t('Close')} className="rounded-lg p-2 hover:bg-slate-100"><X size={20} /></button>
        </header>
        <div className="flex-1 overflow-y-auto p-5">
          {!ready ? <Loading error={error} /> : (
            <>
              <div className="mb-5 flex flex-wrap items-center gap-2">
                <StatusBadge status={data.case.status} outcome={data.case.outcome} />
                {data.case.triageLevel && <TriageBadge level={data.case.triageLevel} />}
                {data.case.isSample && <SampleTag />}
              </div>
              {data.case.flags?.length > 0 && <p className="mb-5 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">{data.case.flags.map(flagText).join('. ')}</p>}
              <CaseStory detail={data} compact />
            </>
          )}
        </div>
        <footer className="flex gap-2 border-t border-slate-200 p-4">
          <Link to={`/cases/${id}`} className="btn btn-primary flex-1"><ArrowUpRight size={17} aria-hidden />{t('Open full case')}</Link>
          {ready && data.animal && <Link to={`/animals/${data.animal._id}`} className="btn btn-quiet flex-1"><BookOpen size={17} aria-hidden />{t('Passbook')}</Link>}
        </footer>
      </aside>
    </Overlay>
  );
}

/** The cases shown (after filters), as rows for a report. Phone numbers stay masked, as on screen. */
const caseRow = (c) => [fmtDateTime(c.openedAt), c.village ?? '', titleCase(c.animal?.type), c.signCategory ? titleCase(c.signCategory) : '', TRIAGE_WORD[c.triageLevel] ?? '',
  c.medicine ?? '', VERDICT_WORD[c.latestVerdict] ?? '', c.outcome ? titleCase(c.outcome) : titleCase(c.status), c.farmerPhone ?? '',
  c.farmerChannel === 'whatsapp' ? 'Smartphone' : 'Basic phone', c.flags?.length ? c.flags.map(flagText).join('; ') : '', c.isSample ? 'Yes' : ''];
const CASE_HEADER = ['Opened', 'Village', 'Animal', 'Problem', 'Urgency', 'Medicine', 'Result', 'Status', 'Farmer (masked)', 'Phone', 'Needs attention', 'Sample'];

function downloadCasesCsv(rows) {
  downloadCsv(`pashurakshak-cases-${todayIst()}.csv`, CASE_HEADER, rows.map(caseRow));
}

/** Same list as a PDF: what was filtered, a few totals, then the table. */
function downloadCasesPdf(rows, filters) {
  const count = (fn) => rows.filter(fn).length;
  return downloadPdf({
    filename: `pashurakshak-cases-${todayIst()}.pdf`,
    title: 'Cases report',
    subtitle: filters.length ? `Filters: ${filters.join(', ')}` : 'All cases',
    summary: [
      ['Cases', rows.length],
      ['Open', count((c) => c.status === 'OPEN')],
      ['Urgent', count((c) => c.triageLevel === 'RED')],
      ['Unsafe medicine', count((c) => ['BANNED', 'EXPIRED', 'WRONG_ANIMAL'].includes(c.latestVerdict))],
      ['Sample cases', count((c) => c.isSample)],
    ],
    header: CASE_HEADER,
    rows: rows.map(caseRow),
    notes: ['Farmer phone numbers are masked (last 4 digits only). Sample cases are demo data, not real farmers.'],
  });
}

export default function Cases() {
  const t = useT();
  const [params, setParams] = useSearchParams();
  const [sort, setSort] = useState({ key: 'opened', dir: 1 });
  const [openId, setOpenId] = useState(null);
  const f = Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? '']));
  const set = (changes) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) (v ? next.set(k, v) : next.delete(k));
    setParams(next, { replace: true });
  };
  // "Needs attention" is the server's rule; every other filter works on the list already here, so it is instant.
  const { data: all, error } = usePoll(`/api/cases${f.attention ? '?attention=1' : ''}`, 5000);
  const { data: villages } = usePoll('/api/villages');
  const close = useCallback(() => setOpenId(null), []);

  const shown = useMemo(() => {
    const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
    const get = COLUMNS.find(([k]) => k === sort.key)[2];
    return (all ?? [])
      .filter((c) => (!f.status || c.status === f.status)
        && (!f.village || c.village === f.village)
        && (!f.verdict || c.latestVerdict === f.verdict)
        && (!f.outcome || (f.outcome === 'VET' ? ['REFERRED', 'ESCALATED'].includes(c.outcome) : c.outcome === f.outcome))
        && (!f.sign || c.signCategory === f.sign)
        && (!f.triage || c.triageLevel === f.triage)
        && (!f.callback || c.callback === f.callback)
        && (!f.date || istDay.format(new Date(c.openedAt)) === f.date)
        && words.every((w) => [c.animal?.type, c.animal?.tag, titleCase(c.signCategory), c.village, c.medicine, c.farmerPhone].filter(Boolean).join(' ').toLowerCase().includes(w)))
      .sort((a, b) => (get(a) < get(b) ? -1 : get(a) > get(b) ? 1 : 0) * sort.dir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, params, sort]);

  // Filters that came from a click on another page: shown as chips that can be removed.
  const extra = [
    f.verdict && ['verdict', `${t('Result')}: ${t(VERDICT_WORD[f.verdict] ?? f.verdict)}`],
    f.outcome && ['outcome', f.outcome === 'VET' ? t('Sent to a vet') : `${t('Ended')}: ${t(titleCase(f.outcome))}`],
    f.sign && ['sign', `${t('Problem')}: ${t(titleCase(f.sign))}`],
    f.triage && ['triage', `${t('Urgency')}: ${t(TRIAGE_WORD[f.triage] ?? f.triage)}`],
    f.callback && ['callback', `${t('Call-back')}: ${CALLBACK_WORD[f.callback] ?? f.callback}`],
    f.date && ['date', `${t('Opened')} ${fmtDate(`${f.date}T12:00:00`)}`],
  ].filter(Boolean);
  const anyFilter = FILTER_KEYS.some((k) => f[k]);

  return (
    <div className="space-y-5">
      <PageHeader title="Cases" right={all && <DownloadMenu label="Download list" disabled={!shown.length}
        onPdf={() => downloadCasesPdf(shown, [f.status && titleCase(f.status), f.attention && 'Needs attention', f.village, f.q && `"${f.q}"`, ...extra.map(([, text]) => text)].filter(Boolean))}
        onCsv={() => downloadCasesCsv(shown)} />}>
        Every medicine check, followed until the animal recovers. Click a row for the story.
      </PageHeader>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative w-full sm:w-64">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden />
          <input value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder={t('Filter this list')} aria-label={t('Filter this list')} className="input" style={{ paddingLeft: 36 }} />
        </label>
        {[['', 'All'], ['OPEN', 'Open'], ['CLOSED', 'Closed']].map(([v, text]) => (
          <button key={v} className="chip" aria-pressed={f.status === v} onClick={() => set({ status: v })}>{t(text)}</button>
        ))}
        <button className="chip" aria-pressed={Boolean(f.attention)} onClick={() => set({ attention: f.attention ? '' : '1' })}><Flag size={14} aria-hidden />{t('Needs attention')}</button>
        <select value={f.village} onChange={(e) => set({ village: e.target.value })} aria-label={t('Village')} className="chip">
          <option value="">{t('All villages')}</option>
          {villages?.map((v) => <option key={v.name}>{v.name}</option>)}
        </select>
        {extra.map(([k, text]) => (
          <button key={k} className="chip" aria-pressed="true" onClick={() => set({ [k]: '' })} aria-label={`${t('Remove filter')}: ${text}`}>{text}<X size={14} aria-hidden /></button>
        ))}
        {anyFilter && <button onClick={() => setParams({}, { replace: true })} className="px-2 text-sm font-semibold text-emerald-700 hover:underline">{t('Clear all')}</button>}
        {all && <span className="ml-auto text-sm tabular-nums text-slate-500">{t(shown.length === 1 ? '{n} case' : '{n} cases', { n: shown.length })}</span>}
      </div>

      {!all ? <Loading error={error} /> : (
        <div className="panel overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200">
                {COLUMNS.map(([k, label]) => (
                  <th key={k} className={cellClass(k, 'px-4 py-3 font-semibold text-slate-500')} aria-sort={sort.key === k ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
                    <button onClick={() => setSort((s) => ({ key: k, dir: s.key === k ? -s.dir : 1 }))} className={`flex items-center gap-1 hover:text-slate-900 ${sort.key === k ? 'text-slate-900' : ''}`}>
                      {t(label)}{sort.key === k && (sort.dir === 1 ? <ChevronDown size={15} aria-hidden /> : <ChevronUp size={15} aria-hidden />)}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.length === 0 && (
                <tr><td colSpan={COLUMNS.length} className="px-4 py-14 text-center text-slate-500">{anyFilter ? t('No case matches these filters.') : t('No cases yet. The first one appears here when a farmer sends a medicine photo.')}</td></tr>
              )}
              {shown.map((c) => (
                <tr key={c._id} onClick={() => setOpenId(c._id)} className="cursor-pointer transition-colors hover:bg-emerald-50/60">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <AnimalIcon type={c.animal?.type} />
                      <div>
                        <button onClick={(e) => { e.stopPropagation(); setOpenId(c._id); }} className="whitespace-nowrap font-semibold text-slate-900">{t(titleCase(c.animal?.type))} · {t(titleCase(c.signCategory))}</button>
                        <div className="flex items-center gap-1.5 text-xs text-slate-500">
                          {c.farmerPhone}
                          {c.farmerChannel !== 'whatsapp' && <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900" title="No smartphone: reached by SMS, a call or the para-vet"><Phone size={11} aria-hidden />{t('Basic phone')}</span>}
                          {c.isSample && <SampleTag />}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 md:hidden">
                          {c.triageLevel && <TriageBadge level={c.triageLevel} />}
                          {c.latestVerdict && <VerdictBadge verdict={c.latestVerdict} />}
                          <StatusBadge status={c.status} outcome={c.outcome} />
                          <span className="text-xs text-slate-500">{timeAgo(c.openedAt)}</span>
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">{c.village ?? '—'}</td>
                  <td className={cellClass('triage')}>
                    <span className="flex items-center gap-2">
                      <TriageBadge level={c.triageLevel} />
                      {c.flags?.length > 0 && <Flag size={15} className="text-red-600" aria-label={c.flags.map(flagText).join(', ')} />}
                    </span>
                  </td>
                  <td className={cellClass('medicine')}>{c.medicine ?? '—'}</td>
                  <td className={cellClass('verdict')}><VerdictBadge verdict={c.latestVerdict} /></td>
                  <td className={cellClass('status')}><StatusBadge status={c.status} outcome={c.outcome} /></td>
                  <td className={cellClass('opened', 'whitespace-nowrap px-4 py-3 text-slate-500')} title={fmtDate(c.openedAt)}>{timeAgo(c.openedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {openId && <CasePanel id={openId} onClose={close} />}
    </div>
  );
}
