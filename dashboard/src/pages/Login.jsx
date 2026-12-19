import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CircleCheck, HeartPulse, MessageCircle, Milk, Pill } from 'lucide-react';
import { postJson } from '../api.js';
import { useT } from '../i18n.js';

const POINTS = [
  [Pill, 'Checks the medicine', 'A farmer sends a photo and learns if it is right for the animal.'],
  [HeartPulse, 'Follows the animal', 'Check-ins on days 1, 3 and 7 until it recovers.'],
  [Milk, 'Protects the milk', 'A record the dairy can check before buying.'],
];

// A shared view-only login for judges, set only on the hosted site (VITE_JUDGE_USERNAME / VITE_JUDGE_PASSWORD
// in the host's settings, never in the code). When set, the sign-in form starts filled in with it.
const JUDGE = { username: import.meta.env.VITE_JUDGE_USERNAME ?? '', password: import.meta.env.VITE_JUDGE_PASSWORD ?? '' };

export default function Login({ onSignedIn }) {
  const t = useT();
  const [username, setUsername] = useState(JUDGE.username);
  const [password, setPassword] = useState(JUDGE.password);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState('signin'); // signin, forgot, sent

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { user } = await postJson('/api/auth/login', { username, password });
      onSignedIn(user);
    } catch (err) {
      setError(err.message);
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  const askReset = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await postJson('/api/auth/forgot', { username });
      setView('sent');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const show = (v) => {
    setError(null);
    setView(v);
  };

  return (
    <div className="panel mx-auto mt-4 grid max-w-4xl animate-rise overflow-hidden md:grid-cols-2">
      <div className="hidden flex-col justify-between gap-10 on-dark bg-emerald-900 p-9 text-white md:flex">
        <h2 className="text-3xl font-bold leading-tight">{t('Show the medicine, hear if it’s right.')}</h2>
        <ul className="space-y-6">
          {POINTS.map(([Icon, title, text]) => (
            <li key={title} className="flex gap-4">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 text-marigold"><Icon size={20} aria-hidden /></span>
              <span><span className="block font-semibold">{t(title)}</span><span className="block text-sm text-emerald-100">{t(text)}</span></span>
            </li>
          ))}
        </ul>
      </div>

      <div className="p-7 sm:p-9">
        {view === 'forgot' && (
          <>
            <h1 className="text-2xl font-bold text-slate-900">{t('Forgot your password?')}</h1>
            <p className="mt-1 text-sm text-slate-500">Type your username. Your admin will see the request and give you a new password.</p>
            <form onSubmit={askReset} className="mt-6 space-y-4">
              <label className="block text-sm font-semibold text-slate-700">{t('Username')}
                <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus required className="input mt-1" />
              </label>
              {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
              <button disabled={busy} className="btn btn-primary w-full" style={{ padding: 11 }}>{busy ? t('Sending…') : t('Ask for a new password')}</button>
            </form>
            <button onClick={() => show('signin')} className="mt-4 text-sm font-semibold text-emerald-700 hover:underline">{t('Back to sign in')}</button>
          </>
        )}
        {view === 'sent' && (
          <div role="status">
            <CircleCheck size={32} className="text-emerald-700" aria-hidden />
            <h1 className="mt-3 text-2xl font-bold text-slate-900">{t('Request sent')}</h1>
            <p className="mt-1 text-sm text-slate-600">If there is an account called <strong>{username.trim()}</strong>, your admin can now see that you need a new password. They will give it to you themselves.</p>
            <button onClick={() => show('signin')} className="btn btn-primary mt-6">{t('Back to sign in')}</button>
          </div>
        )}
        {view === 'signin' && (<>
        {/* Anyone can use the website chat; the dashboard below needs a staff account. */}
        <a href="/chat" className="group mb-7 flex items-center gap-4 rounded-2xl border-2 border-emerald-200 bg-emerald-50 p-4 transition hover:border-emerald-500 hover:bg-emerald-100">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-white"><MessageCircle size={24} aria-hidden /></span>
          <span className="min-w-0 flex-1">
            <span className="block font-bold text-emerald-900">{t('Farmer? Ask PashuRakshak')}</span>
            <span className="block text-sm text-slate-600">{t('Chat about your animal in English, हिन्दी or ಕನ್ನಡ. No account needed.')}</span>
          </span>
          <ArrowRight size={20} className="shrink-0 text-emerald-700 transition group-hover:translate-x-1" aria-hidden />
        </a>
        <h1 className="text-2xl font-bold text-slate-900">{t('Staff sign in')}</h1>
        <p className="mt-1 text-sm text-slate-500">For vets, para-vets, the department and the team. The dashboard needs an account.</p>
        {JUDGE.username && (
          <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <strong>{t('Judges:')}</strong> {t('a view-only login is filled in. Just click Sign in.')}
          </p>
        )}
        <form onSubmit={submit} className="mt-6 space-y-4">
          <label className="block text-sm font-semibold text-slate-700">{t('Username')}
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus required className="input mt-1" />
          </label>
          <label className="block text-sm font-semibold text-slate-700">{t('Password')}
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required className="input mt-1" />
          </label>
          {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <button disabled={busy} className="btn btn-primary w-full" style={{ padding: 11 }}>{busy ? t('Signing in…') : t('Sign in')}</button>
        </form>
        <button onClick={() => show('forgot')} className="mt-4 text-sm font-semibold text-emerald-700 hover:underline">{t('Forgot password?')}</button>
        <p className="mt-2 text-sm text-slate-500">No account? Ask your PashuRakshak admin.</p>
        </>)}
        <p className="mt-6 border-t border-slate-200 pt-5 text-sm text-slate-600">
          Dairy or milk buyer? <Link to="/verify" className="font-semibold text-emerald-700 hover:underline">Check a milk waiting-period record</Link> without signing in.
        </p>
      </div>
    </div>
  );
}
