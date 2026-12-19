import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, Link, useLocation } from 'react-router-dom';
import 'leaflet/dist/leaflet.css';
import './index.css';
import { usePoll, postJson, getJson, titleCase, UNAUTHORIZED_EVENT } from './api.js';
import Overview from './pages/Overview.jsx';
import Cases from './pages/Cases.jsx';
import Verify from './pages/Verify.jsx';
import CaseDetail from './pages/CaseDetail.jsx';
import Passbook from './pages/Passbook.jsx';
// The map (Leaflet) and the waiting-period record (QR code) are the heaviest pages: loaded only when opened.
const VillageMap = lazy(() => import('./pages/VillageMap.jsx'));
const CleanMilk = lazy(() => import('./pages/CleanMilk.jsx'));
// The public website chat: its own page (no dashboard menu, no sign-in), loaded only on /chat.
const WebChat = lazy(() => import('./pages/WebChat.jsx'));
import Login from './pages/Login.jsx';
import Users from './pages/Users.jsx';
import MyAccount from './pages/MyAccount.jsx';
import Shell, { PublicShell } from './components/Shell.jsx';
import { Loading } from './components/ui.jsx';
import { RisingBanner } from './components/RisingAlerts.jsx';

// Who can open which page. The server enforces the same rules on every request; this only shapes the menu.
const PAGES = {
  overview: ['admin', 'department', 'judge'],
  cases: ['admin', 'vet', 'judge'],
  map: ['admin', 'vet', 'department', 'judge'],
  users: ['admin'],
};
const HOME = { admin: '/', department: '/', vet: '/cases', dairy: '/verify', judge: '/' };
const can = (user, page) => Boolean(user && PAGES[page].includes(user.role));

function NotAllowed({ user }) {
  return (
    <div className="mx-auto max-w-md panel p-8 text-center">
      <div className="text-3xl" aria-hidden>🔒</div>
      <h1 className="mt-2 text-lg font-bold text-slate-900">Not available for your account</h1>
      <p className="mt-1 text-sm text-slate-500">You are signed in as a {titleCase(user.role)}.</p>
      <Link to={HOME[user.role]} className="btn btn-primary mt-4">Go to my start page</Link>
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
    } catch (e) {
      setUser(e.status === 401 ? null : 'offline'); // no answer is not the same as signed out
    }
  }, []);
  useEffect(() => { checkSession(); }, [checkSession]);
  useEffect(() => {
    if (user !== 'offline') return undefined;
    const id = setInterval(checkSession, 5000);
    return () => clearInterval(id);
  }, [user, checkSession]);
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
  // A page that needs an account: sign-in when signed out, a clear message when the role cannot see it.
  const guard = (page, element) => {
    if (!user) return <Login onSignedIn={setUser} />;
    if (!can(user, page)) return <NotAllowed user={user} />;
    return element;
  };
  if (user === 'offline') return <PublicShell><Loading error={{ offline: true }} /></PublicShell>;
  if (user === undefined) return null;
  const pages = (
        <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/login" element={user ? <Navigate to={HOME[user.role]} replace /> : <Login onSignedIn={setUser} />} />
          <Route path="/" element={user && !can(user, 'overview') ? <Navigate to={HOME[user.role]} replace /> : guard('overview', <Overview user={user} canOpenCases={can(user, 'cases')} />)} />
          <Route path="/cases" element={guard('cases', <Cases />)} />
          <Route path="/cases/:id" element={guard('cases', <CaseDetail demoMode={demoControls} canChat={isAdmin || user?.role === 'judge'} />)} />
          <Route path="/animals/:id" element={guard('cases', <Passbook />)} />
          <Route path="/map" element={guard('map', <VillageMap canOpenCases={can(user, 'cases')} />)} />
          <Route path="/users" element={guard('users', <Users me={user} />)} />
          <Route path="/account" element={user === undefined ? null : user ? <MyAccount me={user} /> : <Login onSignedIn={setUser} />} />
          {/* Public: a dairy checks a record without an account. */}
          <Route path="/verify" element={<Verify />} />
          <Route path="/clean-milk/:treatmentId" element={<CleanMilk />} />
          <Route path="*" element={<Navigate to={user ? HOME[user.role] : '/login'} replace />} />
        </Routes>
        </Suspense>
  );
  const isPublic = ['/verify', '/clean-milk'].some((p) => location.pathname.startsWith(p));
  if (!user) return <PublicShell signIn={isPublic}>{pages}</PublicShell>;
  return (
    <Shell user={user} can={(p) => can(user, p)} home={HOME[user.role]} meta={meta} demoControls={demoControls} onSignOut={signOut}>
      {/* The Overview page already lists the rising cases. */}
      {user.role !== 'dairy' && location.pathname !== '/' && <RisingBanner />}
      {pages}
    </Shell>
  );
}

const isChat = window.location.pathname === '/chat' || window.location.pathname.startsWith('/chat/');
createRoot(document.getElementById('root')).render(
  isChat ? <Suspense fallback={null}><WebChat /></Suspense> : <BrowserRouter><App /></BrowserRouter>,
);
