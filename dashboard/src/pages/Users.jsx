// Admins: create dashboard accounts, switch them off, reset passwords. A new password is shown once.
import { useCallback, useState } from 'react';
import { KeyRound, Trash2 } from 'lucide-react';
import { usePoll, postJson, deleteJson, timeAgo, fmtDateTime, titleCase } from '../api.js';
import { Card, Loading, PageHeader } from '../components/ui.jsx';
import { Overlay } from '../components/Shell.jsx';

const ROLE_HELP = {
  admin: 'Everything, including demo controls and accounts',
  vet: 'Cases, passbooks, map and alerts for one village',
  department: 'Numbers, map and alerts. No farmer details',
  dairy: 'Check milk waiting-period records only',
};

export default function Users({ me }) {
  const { data: users, error, reload } = usePoll('/api/users', 15000);
  const { data: villages } = usePoll('/api/villages');
  const [form, setForm] = useState({ username: '', name: '', role: 'vet', village: '' });
  const [shown, setShown] = useState(null); // { username, password } shown once
  const [msg, setMsg] = useState(null);
  const [removing, setRemoving] = useState(null); // the account in the "remove?" question
  const closeRemove = useCallback(() => setRemoving(null), []);

  const create = async (e) => {
    e.preventDefault();
    setMsg(null);
    try {
      const r = await postJson('/api/users', { ...form, village: form.role === 'vet' ? form.village : undefined });
      setShown({ username: r.user.username, password: r.password });
      setForm({ username: '', name: '', role: form.role, village: form.village });
      reload();
    } catch (err) {
      setMsg(err.message);
    }
  };
  const toggle = async (u) => {
    try { await postJson(`/api/users/${u.id}/active`, { active: !u.active }); reload(); } catch (err) { setMsg(err.message); }
  };
  const resetPassword = async (u) => {
    if (!window.confirm(`Give ${u.username} a new password? The old one stops working.`)) return;
    try {
      const r = await postJson(`/api/users/${u.id}/password`, {});
      setShown({ username: u.username, password: r.password });
      reload();
    } catch (err) { setMsg(err.message); }
  };

  const remove = async () => {
    try {
      await deleteJson(`/api/users/${removing.id}`);
    } catch (err) {
      setMsg(err.message);
    }
    setRemoving(null);
    reload();
  };

  if (!users) return <Loading error={error} />;
  const input = 'input mt-1';

  return (
    <div className="space-y-5">
      <PageHeader title="Accounts">Farmers never need an account: they only use WhatsApp or SMS.</PageHeader>

      {shown && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
          <div>
            <div className="font-semibold text-amber-900">Password for {shown.username}. Shown only now, so share it privately.</div>
            <div className="mt-1 font-mono text-lg tracking-wider text-slate-900">{shown.password}</div>
          </div>
          <button onClick={() => setShown(null)} className="rounded-lg border border-amber-400 px-3 py-1.5 text-sm font-semibold text-amber-900">Done</button>
        </div>
      )}
      {msg && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{msg}</p>}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Add an account">
          <form onSubmit={create} className="space-y-3">
            <label className="block text-sm"><span className="font-medium text-slate-700">Username</span>
              <input required value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} className={input} placeholder="e.g. drrao" />
            </label>
            <label className="block text-sm"><span className="font-medium text-slate-700">Full name (optional)</span>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={input} />
            </label>
            <label className="block text-sm"><span className="font-medium text-slate-700">Role</span>
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} className={input}>
                {Object.keys(ROLE_HELP).map((r) => <option key={r} value={r}>{titleCase(r)}</option>)}
              </select>
              <span className="mt-1 block text-xs text-slate-500">{ROLE_HELP[form.role]}</span>
            </label>
            {form.role === 'vet' && (
              <label className="block text-sm"><span className="font-medium text-slate-700">Village</span>
                <select required value={form.village} onChange={(e) => setForm({ ...form, village: e.target.value })} className={input}>
                  <option value="">Choose…</option>
                  {villages?.map((v) => <option key={v.name}>{v.name}</option>)}
                </select>
              </label>
            )}
            <button className="btn btn-primary w-full">Create (password is generated)</button>
          </form>
        </Card>

        <Card title={`Accounts (${users.length})`} className="overflow-x-auto lg:col-span-2">
          <table className="w-full text-left text-sm">
            <thead className="text-slate-500">
              <tr><th className="pb-2">User</th><th className="pb-2">Role</th><th className="pb-2">Last sign-in</th><th className="pb-2" /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className={`py-3 ${u.active ? '' : 'opacity-60'}`}>
                    <div className="font-medium text-slate-800">{u.username}{String(u.id) === String(me.id) && <span className="ml-1 text-xs text-slate-400">(you)</span>}</div>
                    {u.name && <div className="text-xs text-slate-500">{u.name}</div>}
                    {!u.active && <div className="text-xs font-semibold text-slate-600">Switched off</div>}
                    {u.active && u.resetRequestedAt && <div className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900"><KeyRound size={12} aria-hidden />Forgot password, {timeAgo(u.resetRequestedAt)}</div>}
                  </td>
                  <td className="py-2">{titleCase(u.role)}{u.village && <span className="text-slate-500"> · {u.village}</span>}</td>
                  <td className="py-2 text-slate-500">{u.lastLoginAt ? fmtDateTime(u.lastLoginAt) : 'Never'}</td>
                  <td className="py-2 text-right">
                    {String(u.id) !== String(me.id) && (
                      <span className="flex flex-wrap justify-end gap-2">
                        {u.active && <button onClick={() => resetPassword(u)} className="btn btn-quiet">New password</button>}
                        <button onClick={() => toggle(u)} className="btn btn-quiet">{u.active ? 'Switch off' : 'Switch on'}</button>
                        {!u.active && <button onClick={() => setRemoving(u)} className="btn bg-red-50 text-red-700 hover:bg-red-100"><Trash2 size={15} aria-hidden />Remove</button>}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>

      {removing && (
        <Overlay onClose={closeRemove}>
          <div role="dialog" aria-modal="true" aria-label="Remove account" className="w-full max-w-md animate-rise rounded-2xl bg-surface p-6 shadow-lift">
            <h2 className="text-xl font-bold text-slate-900">Remove {removing.username}?</h2>
            <p className="mt-2 text-sm text-slate-600">This account is deleted for good. To use the dashboard again, this person needs a new one. No cases are deleted.</p>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={closeRemove} autoFocus className="btn btn-quiet">Keep account</button>
              <button onClick={remove} className="btn btn-danger">Remove account</button>
            </div>
          </div>
        </Overlay>
      )}
    </div>
  );
}
