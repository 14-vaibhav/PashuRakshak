// Every signed-in user: see who you are and change your own password.
import { useState } from 'react';
import { postJson, titleCase } from '../api.js';
import { Card, Field } from '../components/ui.jsx';

export default function MyAccount({ me }) {
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', repeat: '' });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setMsg(null);
    if (form.newPassword !== form.repeat) return setMsg({ ok: false, text: 'The two new passwords are not the same' });
    setBusy(true);
    try {
      await postJson('/api/auth/password', { currentPassword: form.currentPassword, newPassword: form.newPassword });
      setForm({ currentPassword: '', newPassword: '', repeat: '' });
      setMsg({ ok: true, text: 'Password changed. Use the new one next time you sign in.' });
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  };
  const input = 'mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm';

  return (
    <div className="mx-auto max-w-md space-y-4">
      <h1 className="text-2xl font-bold text-slate-900">My account</h1>
      <Card>
        <dl className="grid grid-cols-2 gap-4">
          <Field label="Username">{me.username}</Field>
          <Field label="Role">{titleCase(me.role)}{me.village ? ` · ${me.village}` : ''}</Field>
        </dl>
      </Card>
      <Card title="Change my password">
        <form onSubmit={submit} className="space-y-3">
          <label className="block text-sm"><span className="font-medium text-slate-700">Current password</span>
            <input type="password" autoComplete="current-password" required value={form.currentPassword}
              onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} className={input} />
          </label>
          <label className="block text-sm"><span className="font-medium text-slate-700">New password (8+ characters)</span>
            <input type="password" autoComplete="new-password" required minLength={8} value={form.newPassword}
              onChange={(e) => setForm({ ...form, newPassword: e.target.value })} className={input} />
          </label>
          <label className="block text-sm"><span className="font-medium text-slate-700">New password again</span>
            <input type="password" autoComplete="new-password" required minLength={8} value={form.repeat}
              onChange={(e) => setForm({ ...form, repeat: e.target.value })} className={input} />
          </label>
          {msg && <p role="alert" className={`rounded-lg px-3 py-2 text-sm ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>{msg.text}</p>}
          <button disabled={busy} className="w-full rounded-lg bg-emerald-700 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
            {busy ? 'Saving…' : 'Change password'}
          </button>
        </form>
      </Card>
    </div>
  );
}
