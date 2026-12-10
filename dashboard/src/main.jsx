import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, NavLink, Route, Routes, Link, useLocation } from 'react-router-dom';
import 'leaflet/dist/leaflet.css';
import './index.css';
import { usePoll, postJson, getJson, titleCase, UNAUTHORIZED_EVENT } from './api.js';
import Overview from './pages/Overview.jsx';
import Cases from './pages/Cases.jsx';
import LiveDemo from './pages/LiveDemo.jsx';
import Verify from './pages/Verify.jsx';
import CaseDetail from './pages/CaseDetail.jsx';
import Passbook from './pages/Passbook.jsx';
// The map (Leaflet) and the proof page (QR code) are the heaviest pages: loaded only when opened.
const VillageMap = lazy(() => import('./pages/VillageMap.jsx'));
const CleanMilk = lazy(() => import('./pages/CleanMilk.jsx'));
import Login from './pages/Login.jsx';
import Users from './pages/Users.jsx';
import MyAccount from './pages/MyAccount.jsx';
import { RisingBanner } from './components/RisingAlerts.jsx';

// Who can open which page. The server enforces the same rules on every request; this only shapes the menu.
const PAGES = {
  overview: ['admin', 'department'],
  cases: ['admin', 'vet'],
  map: ['admin', 'vet', 'department'],
  live: ['admin'],
  users: ['admin'],
};
const HOME = { admin: '/', department: '/', vet: '/cases', dairy: '/verify' };
const can = (user, page) => Boolean(user && PAGES[page].includes(user.role));

function ResetButton() {
  const [busy, setBusy] = useState(false);
  const reset = async () => {
    if (!window.confirm('Delete all live demo cases and re-seed the sample data?')) return;
    setBusy(true);
    try {
      await postJson('/demo/reset');
      window.location.assign('/');
    } catch (e) {
      window.alert(`Reset failed: ${e.message}`);
      setBusy(false);
    }
  };
  return (
    <button onClick={reset} disabled={busy} className="rounded-lg border border-white/30 px-3 py-1.5 text-sm font-semibold text-white hover:bg-white/10 disabled:opacity-50">
      {busy ? 'Resetting…' : 'Reset demo data'}
    </button>
  );
}

function NotAllowed({ user }) {
  return (
    <div className="mx-auto max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
      <div className="text-3xl" aria-hidden>🔒</div>
      <h1 className="mt-2 text-lg font-bold text-slate-900">Not available for your account</h1>
      <p className="mt-1 text-sm text-slate-500">You are signed in as a {titleCase(user.role)}.</p>
      <Link to={HOME[user.role]} className="mt-4 inline-block rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white">Go to my start page</Link>
    </div>
  );
}

function App() {
  const { data: meta } = usePoll('/api/meta');
  const [user, setUser] = useState(undefined); // undefined = still checking, null = signed out
  const location = useLocation();

  const checkSession = useCallback(async () => {
    try {
      setUser((await getJson('/api/auth/me')).user);
    } catch {
      setUser(null);
    }
  }, []);
  useEffect(() => { checkSession(); }, [checkSession]);
  // Any 401 from the API (session expired) shows the sign-in page again.
  useEffect(() => {
    const onUnauthorized = () => setUser(null);
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, []);

  const signOut = async () => {
    await postJson('/api/auth/logout').catch(() => {});
    setUser(null);
  };

  const isAdmin = user?.role === 'admin';
  const demoControls = Boolean(meta?.demoMode && isAdmin);
  const link = ({ isActive }) => `rounded-lg px-3 py-1.5 text-sm font-semibold ${isActive ? 'bg-white/15 text-white' : 'text-emerald-100 hover:text-white'}`;

  // A page that needs an account: sign-in when signed out, a clear message when the role cannot see it.
  const guard = (page, element) => {
    if (user === undefined) return <p className="p-4 text-sm text-slate-500">Loading…</p>;
    if (!user) return <Login onSignedIn={setUser} />;
    if (!can(user, page)) return <NotAllowed user={user} />;
    return element;
  };
  // On the public pages (Verify, clean-milk proof) a signed-out visitor gets a "Staff sign in" link.
  const isProtectedPath = !['/verify', '/clean-milk'].some((p) => location.pathname.startsWith(p));

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-emerald-800 shadow print:hidden">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-6">
            <Link to={user ? HOME[user.role] : '/'}>
              <div className="text-lg font-bold text-white">PashuRakshak</div>
              <div className="text-xs text-emerald-200">Show the medicine, hear if it's right</div>
            </Link>
            <nav className="flex flex-wrap gap-1">
              {can(user, 'overview') && <NavLink to="/" end className={link}>Overview</NavLink>}
              {can(user, 'cases') && <NavLink to="/cases" end className={link}>Cases</NavLink>}
              {can(user, 'map') && <NavLink to="/map" className={link}>Village map</NavLink>}
              {can(user, 'live') && <NavLink to="/live" className={link}>Live demo</NavLink>}
              <NavLink to="/verify" className={link}>Verify proof</NavLink>
              {can(user, 'users') && <NavLink to="/users" className={link}>Accounts</NavLink>}
            </nav>
          </div>
          <div className="flex items-center gap-3">
            {meta?.useFakeA && isAdmin && <span className="rounded bg-amber-400 px-2 py-0.5 text-xs font-bold text-amber-950">FAKE A</span>}
            {demoControls && <ResetButton />}
            {user ? (
              <div className="flex items-center gap-2">
                <div className="text-right leading-tight">
                  <Link to="/account" className="text-sm font-semibold text-white hover:underline" title="My account and password">{user.name || user.username}</Link>
                  <div className="text-[11px] text-emerald-200">{titleCase(user.role)}{user.village ? ` · ${user.village}` : ''}</div>
                </div>
                <button onClick={signOut} className="rounded-lg border border-white/30 px-3 py-1.5 text-sm font-semibold text-white hover:bg-white/10">Sign out</button>
              </div>
            ) : null}
            {user === null && !isProtectedPath && (
              <Link to="/login" className="rounded-lg border border-white/30 px-3 py-1.5 text-sm font-semibold text-white hover:bg-white/10">Staff sign in</Link>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl space-y-4 px-4 py-6 print:max-w-none print:p-0">
        {user && user.role !== 'dairy' && <RisingBanner />}
        <Suspense fallback={<p className="p-4 text-sm text-slate-500">Loading…</p>}>
        <Routes>
          <Route path="/login" element={user ? <Navigate to={HOME[user.role]} replace /> : <Login onSignedIn={setUser} />} />
          <Route path="/" element={user && !can(user, 'overview') ? <Navigate to={HOME[user.role]} replace /> : guard('overview', <Overview canOpenCases={can(user, 'cases')} />)} />
          <Route path="/cases" element={guard('cases', <Cases />)} />
          <Route path="/cases/:id" element={guard('cases', <CaseDetail demoMode={demoControls} />)} />
          <Route path="/animals/:id" element={guard('cases', <Passbook />)} />
          <Route path="/map" element={guard('map', <VillageMap canOpenCases={can(user, 'cases')} />)} />
          <Route path="/live" element={guard('live', <LiveDemo demoMode={demoControls} />)} />
          <Route path="/users" element={guard('users', <Users me={user} />)} />
          <Route path="/account" element={user === undefined ? null : user ? <MyAccount me={user} /> : <Login onSignedIn={setUser} />} />
          {/* Public: a dairy checks a proof without an account. */}
          <Route path="/verify" element={<Verify />} />
          <Route path="/clean-milk/:treatmentId" element={<CleanMilk />} />
          <Route path="*" element={<Navigate to={user ? HOME[user.role] : '/login'} replace />} />
        </Routes>
        </Suspense>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<BrowserRouter><App /></BrowserRouter>);
