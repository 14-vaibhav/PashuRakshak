import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, NavLink, Route, Routes } from 'react-router-dom';
import 'leaflet/dist/leaflet.css';
import './index.css';
import { usePoll, postJson } from './api.js';
import Overview from './pages/Overview.jsx';
import Cases from './pages/Cases.jsx';
import LiveDemo from './pages/LiveDemo.jsx';
import Verify from './pages/Verify.jsx';
import CaseDetail from './pages/CaseDetail.jsx';
import Passbook from './pages/Passbook.jsx';
import VillageMap from './pages/VillageMap.jsx';
import CleanMilk from './pages/CleanMilk.jsx';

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

function App() {
  const { data: meta } = usePoll('/api/meta');
  const link = ({ isActive }) => `rounded-lg px-3 py-1.5 text-sm font-semibold ${isActive ? 'bg-white/15 text-white' : 'text-emerald-100 hover:text-white'}`;
  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-emerald-800 shadow print:hidden">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-6">
            <div>
              <div className="text-lg font-bold text-white">PashuRakshak</div>
              <div className="text-xs text-emerald-200">Show the medicine, hear if it's right</div>
            </div>
            <nav className="flex gap-1">
              <NavLink to="/" end className={link}>Overview</NavLink>
              <NavLink to="/cases" end className={link}>Cases</NavLink>
              <NavLink to="/map" className={link}>Village map</NavLink>
              <NavLink to="/live" className={link}>Live demo</NavLink>
              <NavLink to="/verify" className={link}>Verify proof</NavLink>
            </nav>
          </div>
          <div className="flex items-center gap-3">
            {meta?.useFakeA && <span className="rounded bg-amber-400 px-2 py-0.5 text-xs font-bold text-amber-950">FAKE A</span>}
            {meta?.demoMode && <ResetButton />}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6 print:max-w-none print:p-0">
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="/cases" element={<Cases />} />
          <Route path="/live" element={<LiveDemo demoMode={meta?.demoMode} />} />
          <Route path="/cases/:id" element={<CaseDetail demoMode={meta?.demoMode} />} />
          <Route path="/animals/:id" element={<Passbook />} />
          <Route path="/map" element={<VillageMap />} />
          <Route path="/clean-milk/:treatmentId" element={<CleanMilk />} />
          <Route path="/verify" element={<Verify />} />
        </Routes>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<BrowserRouter><App /></BrowserRouter>);
