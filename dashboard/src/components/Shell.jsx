// The frame around every page: sidebar, top bar, quick search, live notices.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Bell, BellOff, ClipboardList, Languages, LayoutDashboard, LogOut, Map, Menu, Moon, RotateCcw, Search, ShieldCheck, Siren, Sun, TriangleAlert, Users, WifiOff, X } from 'lucide-react';
import { getJson, postJson, titleCase, timeAgo, useOnline, usePoll } from '../api.js';
import { useTheme } from '../theme.js';
import { LANGS, setLang, translate, useLang, useT } from '../i18n.js';
import { AnimalIcon, VerdictBadge } from './ui.jsx';

const NAV = [
  { page: 'overview', to: '/', label: 'Overview', icon: LayoutDashboard },
  { page: 'cases', to: '/cases', label: 'Cases', icon: ClipboardList },
  { page: 'map', to: '/map', label: 'Village map', icon: Map },
  { page: null, to: '/verify', label: 'Verify record', icon: ShieldCheck },
  { page: 'users', to: '/users', label: 'Accounts', icon: Users },
];

export function Logo({ dark = false }) {
  return (
    <span className="flex items-center gap-3">
      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-marigold text-xl" aria-hidden>🐄</span>
      <span className={`font-display text-xl font-bold ${dark ? 'text-slate-900' : 'text-white'}`}>PashuRakshak</span>
    </span>
  );
}

/** Switches between light and dark. The choice is remembered on this computer. */
function ThemeButton({ className = '' }) {
  const t = useT();
  const [theme, toggle] = useTheme();
  const text = theme === 'dark' ? t('Switch to light mode') : t('Switch to dark mode');
  return (
    <button onClick={toggle} aria-label={text} title={text} className={`shrink-0 rounded-xl border border-slate-200 bg-surface p-2 text-slate-600 transition-colors hover:border-emerald-400 hover:text-slate-900 ${className}`}>
      {theme === 'dark' ? <Sun size={18} aria-hidden /> : <Moon size={18} aria-hidden />}
    </button>
  );
}

export function Overlay({ onClose, children, className = 'items-center justify-center p-4' }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className={`fixed inset-0 z-50 flex animate-fade bg-black/50 ${className}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      {children}
    </div>
  );
}

/** Deletes real cases, so it asks for the word RESET first. */
function ResetDialog({ onClose }) {
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const reset = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await postJson('/demo/reset');
      window.location.assign('/');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Overlay onClose={onClose}>
      <form onSubmit={reset} role="dialog" aria-modal="true" aria-label="Reset demo data" className="w-full max-w-md animate-rise rounded-2xl bg-surface p-6 shadow-lift">
        <TriangleAlert className="text-red-600" size={28} aria-hidden />
        <h2 className="mt-3 text-xl font-bold text-slate-900">Delete every real case?</h2>
        <p className="mt-2 text-sm text-slate-600">This removes all cases, animals, medicines and alerts, then loads the sample cases. Everyone who shares this database loses them too. It cannot be undone.</p>
        <label className="mt-4 block text-sm font-medium text-slate-700">Type RESET to confirm
          <input autoFocus value={word} onChange={(e) => setWord(e.target.value)} className="input mt-1" />
        </label>
        {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn btn-quiet">Cancel</button>
          <button disabled={word !== 'RESET' || busy} className="btn btn-danger">{busy ? 'Deleting…' : 'Delete and reload samples'}</button>
        </div>
      </form>
    </Overlay>
  );
}

/** Ctrl+K: jump to a page, a village or a case. */
function QuickSearch({ onClose, pages, can }) {
  const [q, setQ] = useState('');
  const [cases, setCases] = useState([]);
  const [villages, setVillages] = useState([]);
  const [at, setAt] = useState(0);
  const list = useRef(null);
  const navigate = useNavigate();
  useEffect(() => {
    if (can('cases')) getJson('/api/cases').then(setCases).catch(() => {});
    if (can('map')) getJson('/api/villages').then(setVillages).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const results = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (...parts) => {
      const text = parts.filter(Boolean).join(' ').toLowerCase();
      return words.every((w) => text.includes(w));
    };
    return [
      ...pages.filter((p) => hit(p.label)).map((p) => ({ key: p.to, to: p.to, icon: <p.icon size={18} />, title: p.label, sub: 'Page' })),
      ...villages.filter((v) => hit(v.name, v.district)).map((v) => ({
        key: v.name, to: `/map?village=${encodeURIComponent(v.name)}`, icon: <Map size={18} />, title: v.name, sub: `Village · ${v.openCases} open`,
      })),
      ...cases.filter((c) => hit(c.animal?.type, titleCase(c.signCategory), c.village, c.medicine, c.farmerPhone, c.animal?.tag)).slice(0, 8).map((c) => ({
        key: c._id,
        to: `/cases/${c._id}`,
        icon: <AnimalIcon type={c.animal?.type} className="h-8 w-8 text-base" />,
        title: `${titleCase(c.animal?.type)} · ${titleCase(c.signCategory)}`,
        sub: `${c.village ?? 'No village'} · ${c.medicine ?? 'no medicine yet'} · ${timeAgo(c.openedAt)}`,
        verdict: c.latestVerdict,
      })),
    ];
  }, [q, cases, villages, pages]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [at]);
  const go = (r) => {
    if (!r) return;
    onClose();
    navigate(r.to);
  };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(i + 1, results.length - 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
    if (e.key === 'Enter') go(results[at]);
  };
  return (
    <Overlay onClose={onClose} className="items-start justify-center p-4 pt-[12vh]">
      <div role="dialog" aria-modal="true" aria-label="Search" className="w-full max-w-xl animate-rise overflow-hidden rounded-2xl bg-surface shadow-lift">
        <div className="flex items-center gap-3 border-b border-slate-200 px-5">
          <Search size={18} className="text-slate-400" aria-hidden />
          <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} onKeyDown={onKey}
            placeholder="Search cases, villages, medicines" aria-label="Search" style={{ outline: 'none' }} className="flex-1 py-4 text-base placeholder:text-slate-400" />
          <button onClick={onClose} className="text-xs font-semibold text-slate-500">Esc</button>
        </div>
        <ul ref={list} role="listbox" className="max-h-[52vh] overflow-y-auto p-2">
          {results.length === 0 && <li className="px-3 py-8 text-center text-sm text-slate-500">Nothing matches “{q}”.</li>}
          {results.map((r, i) => (
            <li key={r.key} role="option" aria-selected={i === at} onMouseEnter={() => setAt(i)} onClick={() => go(r)}
              className={`flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 ${i === at ? 'bg-emerald-50' : ''}`}>
              <span className="flex h-8 w-8 items-center justify-center text-slate-500">{r.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-slate-800">{r.title}</span>
                <span className="block truncate text-xs text-slate-500">{r.sub}</span>
              </span>
              {r.verdict && <VerdictBadge verdict={r.verdict} />}
            </li>
          ))}
        </ul>
      </div>
    </Overlay>
  );
}

// A short two-note chime made in the browser (no sound file). Emergencies play it twice.
function chime(urgent) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const notes = urgent ? [880, 660, 880, 660] : [660, 880];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const at = ctx.currentTime + i * 0.18;
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.18, at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
      o.connect(g).connect(ctx.destination);
      o.start(at);
      o.stop(at + 0.17);
    });
    setTimeout(() => ctx.close(), 1200);
  } catch { /* no sound on this browser: the notice still shows */ }
}

const SOUND_KEY = 'pr.sound';
function useSound() {
  const [on, setOn] = useState(() => { try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch { return true; } });
  const toggle = () => setOn((v) => {
    try { localStorage.setItem(SOUND_KEY, v ? 'off' : 'on'); } catch { /* private window */ }
    return !v;
  });
  return [on, toggle];
}

/**
 * A notice when a case arrives, or a case turns into an emergency, while the dashboard is open.
 * Emergencies are red, stay longer and chime twice. The sound can be turned off in the top bar.
 */
function NewCaseNotice({ sound }) {
  const t = useT();
  const { data: cases } = usePoll('/api/cases', 4000);
  const seen = useRef(null); // case id -> "urgent?" as last seen
  const [notice, setNotice] = useState(null);
  useEffect(() => {
    if (!cases) return;
    const urgent = (c) => c.triageLevel === 'RED' || c.outcome === 'ESCALATED';
    let next = null;
    if (seen.current) {
      for (const c of cases) {
        const before = seen.current.get(c._id);
        if (before === undefined) next = next?.urgent ? next : { c, urgent: urgent(c), isNew: true };
        else if (!before && urgent(c)) next = { c, urgent: true, isNew: false };
      }
    }
    seen.current = new globalThis.Map(cases.map((c) => [c._id, urgent(c)])); // "Map" here is the map icon
    if (next) {
      setNotice(next);
      if (sound) chime(next.urgent);
    }
  }, [cases, sound]);
  useEffect(() => {
    if (!notice) return undefined;
    const id = setTimeout(() => setNotice(null), notice.urgent ? 25000 : 10000);
    return () => clearTimeout(id);
  }, [notice]);
  if (!notice) return null;
  const { c, urgent, isNew } = notice;
  const problem = c.signCategory ? t(titleCase(c.signCategory)) : t(urgent ? 'Emergency' : 'Problem not told yet');
  const what = `${t(titleCase(c.animal?.type))} · ${problem}`;
  const title = urgent ? (c.outcome === 'ESCALATED' ? t('Emergency: told to call 1962') : t('Urgent case')) : t('New case from {village}', { village: c.village ?? t('a farmer') });
  return (
    <div role={urgent ? 'alert' : 'status'} className={`fixed inset-x-0 bottom-5 z-40 mx-auto flex w-[min(92vw,440px)] animate-rise items-center gap-3 rounded-2xl p-3 pr-4 text-white shadow-lift print:hidden
      ${urgent ? 'bg-[#b42323] ring-4 ring-red-300/60' : 'on-dark bg-emerald-950'}`}>
      {urgent ? <span className="flex h-9 w-9 shrink-0 animate-pulse items-center justify-center rounded-xl bg-white/20"><Siren size={20} aria-hidden /></span> : <AnimalIcon type={c.animal?.type} />}
      <Link to={`/cases/${c._id}`} onClick={() => setNotice(null)} className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{title}</span>
        <span className={`block truncate text-xs ${urgent ? 'text-red-100' : 'text-emerald-200'}`}>{what}{urgent && c.village ? ` · ${c.village}` : ''}{!isNew ? '' : ` · ${t('just now')}`}</span>
      </Link>
      <button onClick={() => setNotice(null)} aria-label={t('Close')}><X size={18} /></button>
    </div>
  );
}

function SoundButton({ on, toggle }) {
  const t = useT();
  const text = on ? t('Turn off the new-case sound') : t('Turn on the new-case sound');
  return (
    <button onClick={toggle} aria-label={text} title={text} aria-pressed={on} className="shrink-0 rounded-xl border border-slate-200 bg-surface p-2 text-slate-600 transition-colors hover:border-emerald-400 hover:text-emerald-700">
      {on ? <Bell size={18} aria-hidden /> : <BellOff size={18} aria-hidden />}
    </button>
  );
}

/** English / हिन्दी / ಕನ್ನಡ for the dashboard. The choice is remembered on this computer. */
function LangButton() {
  const t = useT();
  const lang = useLang();
  return (
    <label className="flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-surface py-1 pl-2.5 pr-1 text-slate-600 hover:border-emerald-400" title={lang === 'en' ? 'Language' : t('Draft translation: being checked by a native speaker')}>
      <Languages size={17} aria-hidden />
      <select value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Language / भाषा / ಭಾಷೆ" className="bg-transparent py-1 pr-1 text-sm font-semibold outline-none">
        {LANGS.map(([k, name]) => <option key={k} value={k}>{name}</option>)}
      </select>
    </label>
  );
}

function LiveStatus({ online }) {
  const t = useT();
  if (!online) return <span role="status" className="ml-auto flex shrink-0 items-center gap-2 text-sm font-semibold text-red-700"><WifiOff size={16} aria-hidden /><span className="hidden sm:inline">{t('Reconnecting')}</span></span>;
  return (
    <span role="status" className="ml-auto flex shrink-0 items-center gap-2 text-sm font-semibold text-emerald-700">
      <span className="relative flex h-2.5 w-2.5">
        <span className="absolute inset-0 animate-ping rounded-full bg-emerald-400 opacity-60 [animation-duration:2s]" />
        <span className="relative h-2.5 w-2.5 rounded-full bg-emerald-500" />
      </span>
      <span className="hidden sm:inline">{t('Live')}</span>
    </span>
  );
}

/** How many people are waiting for a new password (admins only). */
function ResetRequests() {
  const { data } = usePoll('/api/users', 30000);
  const n = (data ?? []).filter((u) => u.active && u.resetRequestedAt).length;
  if (!n) return null;
  return <span className="ml-auto rounded-full bg-marigold px-2 py-0.5 text-xs font-bold text-emerald-950" title="Forgot their password">{n}</span>;
}

export default function Shell({ user, can, home, meta, demoControls, onSignOut, children }) {
  const t = useT();
  const [sound, toggleSound] = useSound();
  const [menu, setMenu] = useState(false);
  const [search, setSearch] = useState(false);
  const [resetting, setResetting] = useState(false);
  const online = useOnline();
  const { pathname } = useLocation();
  const pages = NAV.filter((n) => !n.page || can(n.page));
  useEffect(() => { setMenu(false); }, [pathname]);
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearch(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const sidebar = (
    <div className="flex h-full flex-col gap-6 on-dark overflow-y-auto bg-emerald-950 px-4 py-5">
      <Link to={home} className="px-2"><Logo /></Link>
      <nav className="flex flex-col gap-1" aria-label="Pages">
        {pages.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} end={to === '/'}
            className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors ${isActive ? 'bg-white text-emerald-900' : 'text-emerald-100 hover:bg-white/10 hover:text-white'}`}>
            <Icon size={19} aria-hidden />{t(label)}{to === '/users' && <ResetRequests />}
          </NavLink>
        ))}
      </nav>
      <div className="mt-auto space-y-3">
        {meta?.useFakeA && user.role === 'admin' && (
          <div className="rounded-xl bg-white/10 px-3 py-2.5 text-xs leading-relaxed text-emerald-100">
            <span className="font-semibold text-marigold">{t('Test mode.')}</span> {t('WhatsApp and photo reading use stand-ins.')}
          </div>
        )}
        {demoControls && (
          <button onClick={() => { setMenu(false); setResetting(true); }} className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-semibold text-emerald-100 hover:bg-white/10">
            <RotateCcw size={18} aria-hidden />{t('Reset demo data')}
          </button>
        )}
        <div className="flex items-center gap-2 border-t border-white/10 pt-4">
          <Link to="/account" title="My account and password" className="flex min-w-0 flex-1 items-center gap-3 rounded-xl p-1 hover:bg-white/10">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand text-sm font-bold text-white" aria-hidden>{(user.name || user.username)[0].toUpperCase()}</span>
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-sm font-semibold text-white">{user.name || user.username}</span>
              <span className="block truncate text-xs text-emerald-200">{t(titleCase(user.role))}{user.village ? ` · ${user.village}` : ''}</span>
            </span>
          </Link>
          <button onClick={onSignOut} aria-label={t('Sign out')} title={t('Sign out')} className="rounded-lg p-2 text-emerald-100 hover:bg-white/10"><LogOut size={18} /></button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen lg:pl-60 print:pl-0">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 lg:block print:hidden">{sidebar}</aside>
      {menu && (
        <div className="fixed inset-0 z-40 animate-fade bg-black/50 lg:hidden" onMouseDown={(e) => e.target === e.currentTarget && setMenu(false)}>
          <div className="h-full w-64">{sidebar}</div>
        </div>
      )}

      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3 lg:px-8 print:hidden">
        <button onClick={() => setMenu(true)} aria-label={t('Open menu')} className="rounded-lg p-2 hover:bg-slate-200 lg:hidden"><Menu size={20} /></button>
        {(can('cases') || can('map')) && (
          <button onClick={() => setSearch(true)} className="flex min-w-0 max-w-md flex-1 items-center gap-3 rounded-xl border border-slate-200 bg-surface px-3.5 py-2 text-left text-sm text-slate-500 transition-colors hover:border-emerald-400">
            <Search size={17} className="shrink-0" aria-hidden /><span className="flex-1 truncate">{t('Search cases, villages, medicines')}</span>
            <kbd className="hidden rounded-md bg-slate-100 px-1.5 py-0.5 font-sans text-xs font-semibold sm:block">Ctrl K</kbd>
          </button>
        )}
        <LiveStatus online={online} />
        {can('cases') && <SoundButton on={sound} toggle={toggleSound} />}
        <LangButton />
        <ThemeButton />
      </header>
      {!online && (
        <div className="border-b border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800 lg:px-8 print:hidden" role="alert">
          {t('The server or the database is not answering, so this page may be out of date. Trying again by itself.')}
        </div>
      )}
      <main className="mx-auto max-w-[1320px] space-y-5 px-4 py-6 lg:px-8 print:max-w-none print:p-0">{children}</main>
      {search && <QuickSearch onClose={() => setSearch(false)} pages={pages} can={can} />}
      {resetting && <ResetDialog onClose={() => setResetting(false)} />}
      {can('cases') && <NewCaseNotice sound={sound} />}
    </div>
  );
}

/** Signed-out frame: sign-in and the public Verify page. */
export function PublicShell({ children, signIn = false }) {
  useLang(); // re-draw when the language changes
  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-slate-200 bg-surface px-4 py-3 sm:px-8 print:hidden">
        <Link to="/"><Logo dark /></Link>
        <div className="flex items-center gap-2">
          {signIn && <Link to="/login" className="btn btn-quiet">{translate('Staff sign in')}</Link>}
          <LangButton />
          <ThemeButton />
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8 print:p-0">{children}</main>
    </div>
  );
}
