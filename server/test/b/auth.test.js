// Dashboard sign-in, roles and the "cases rising" early warning.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startDb, stopDb, clearDb, recordingScheduler } from './_setup.js';

const { createApp } = await import('../../src/app.js');
const { createUser, resetLoginLimits } = await import('../../src/b/api/auth.js');
const { seedSampleData } = await import('../../src/b/db/sampleData.js');
const { computeTrends, TREND_RULE } = await import('../../src/b/api/trends.js');
const M = await import('../../src/b/db/models.js');

let server;
let base;
const DAY = 24 * 3600 * 1000;

async function req(path, { method = 'GET', cookie = '', body } = {}) {
  const r = await fetch(base + path, {
    method,
    headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await r.json(); } catch { /* not json */ }
  return { status: r.status, body: json, setCookie: r.headers.get('set-cookie') };
}
async function login(username, password) {
  const r = await req('/api/auth/login', { method: 'POST', body: { username, password } });
  return { ...r, cookie: r.setCookie ? r.setCookie.split(';')[0] : '' };
}

before(async () => {
  await startDb();
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close();
  await stopDb();
});
beforeEach(async () => {
  await clearDb();
  recordingScheduler();
  await seedSampleData();
  await createUser({ username: 'admin', password: 'admin-pass-1', role: 'admin' });
  await createUser({ username: 'drrao', password: 'vet-pass-123', role: 'vet', village: 'Hosahalli' });
  await createUser({ username: 'dept', password: 'dept-pass-12', role: 'department' });
  await createUser({ username: 'dairy', password: 'dairy-pass-1', role: 'dairy' });
});

test('without signing in: dashboard data, photos and demo controls are closed; public pages stay open', async () => {
  for (const p of ['/api/cases', '/api/stats', '/api/chats', '/api/villages', '/api/alerts', '/api/trends', '/api/users', '/api/auth/me']) {
    assert.equal((await req(p)).status, 401, p);
  }
  assert.equal((await req('/uploads/anything.jpg')).status, 401, 'medicine photos need a login');
  assert.equal((await req('/demo/reset', { method: 'POST' })).status, 401, 'demo reset needs a login');
  assert.equal((await req('/api/meta')).status, 200);
  assert.equal((await req('/health')).status, 200);
  assert.equal((await req('/api/verify/PR-2222-3333')).status, 404, 'verify is public (404 = not found, not 401)');
  const proof = await M.Treatment.findOne({ proofCode: { $ne: null } });
  assert.equal((await req(`/api/clean-milk/${proof._id}`)).status, 200, 'the clean-milk proof link works for a dairy');
});

test('sign in, me, sign out; the cookie is httpOnly; wrong password and unknown user look the same', async () => {
  const ok = await login('ADMIN', 'admin-pass-1'); // usernames are not case-sensitive
  assert.equal(ok.status, 200);
  assert.match(ok.setCookie, /HttpOnly/i);
  assert.match(ok.setCookie, /SameSite=Lax/i);
  assert.equal(ok.body.user.role, 'admin');
  assert.equal('passwordHash' in ok.body.user, false);
  assert.equal((await req('/api/auth/me', { cookie: ok.cookie })).body.user.username, 'admin');

  const wrong = await login('admin', 'nope-nope');
  const nobody = await login('nobody', 'nope-nope');
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong.body, nobody.body, 'cannot tell which usernames exist');

  const out = await req('/api/auth/logout', { method: 'POST', cookie: ok.cookie });
  assert.match(out.setCookie, /pr_session=;/, 'logout clears the cookie');
});

test('a forged or edited session cookie is rejected', async () => {
  const { cookie } = await login('drrao', 'vet-pass-123');
  const [name, value] = cookie.split('=');
  const [payload, sig] = value.split('.');
  const admin = await M.DashboardUser.findOne({ username: 'admin' });
  const forgedPayload = Buffer.from(JSON.stringify({ uid: String(admin._id), exp: Date.now() + DAY })).toString('base64url');
  assert.equal((await req('/api/auth/me', { cookie: `${name}=${forgedPayload}.${sig}` })).status, 401, 'cannot become admin by editing the cookie');
  assert.equal((await req('/api/auth/me', { cookie: `${name}=${payload}.AAAA` })).status, 401);
  assert.equal((await req('/api/auth/me', { cookie: `${name}=garbage` })).status, 401);
});

test('too many wrong passwords are slowed down (429); signing in often is fine', async () => {
  for (let i = 0; i < 15; i++) assert.equal((await login('drrao', 'vet-pass-123')).status, 200, 'many good sign-ins never lock out');
  for (let i = 0; i < 10; i++) await login('dept', `wrong-${i}-xx`);
  const r = await login('dept', 'dept-pass-12');
  assert.equal(r.status, 429, 'even the right password waits after 10 failures');
  assert.equal((await login('admin', 'admin-pass-1')).status, 200, 'other accounts are not affected');
  resetLoginLimits();
});

test('a vet sees only their own village', async () => {
  const { cookie } = await login('drrao', 'vet-pass-123');
  const cases = (await req('/api/cases', { cookie })).body;
  assert.ok(cases.length > 0);
  assert.ok(cases.every((c) => c.village === 'Hosahalli'));
  assert.ok((await req('/api/cases?village=Bidadi', { cookie })).body.every((c) => c.village === 'Hosahalli'), 'cannot ask for another village');
  const other = await M.Case.findOne({ village: 'Bidadi' });
  assert.equal((await req(`/api/cases/${other._id}`, { cookie })).status, 404, "another village's case looks missing");
  assert.equal((await req(`/api/animals/${other.animal}/passbook`, { cookie })).status, 404);
  const own = await M.Case.findOne({ village: 'Hosahalli' });
  assert.equal((await req(`/api/cases/${own._id}`, { cookie })).status, 200);
  assert.equal((await req('/api/stats', { cookie })).status, 403);
  assert.equal((await req('/api/chats', { cookie })).status, 403);
  assert.equal((await req('/demo/reset', { method: 'POST', cookie })).status, 403);
  assert.ok((await req('/api/trends', { cookie })).body.items.every((t) => t.village === 'Hosahalli'));
});

test('the department sees numbers and places, never who the farmer is', async () => {
  const { cookie } = await login('dept', 'dept-pass-12');
  assert.equal((await req('/api/stats', { cookie })).status, 200);
  const cases = (await req('/api/cases', { cookie })).body;
  assert.ok(cases.length > 0 && cases.every((c) => c.farmerPhone === null));
  const any = await M.Case.findOne();
  assert.equal((await req(`/api/cases/${any._id}`, { cookie })).status, 403, 'no case details');
  assert.equal((await req('/api/chats', { cookie })).status, 403);
  assert.equal((await req('/uploads/x.jpg', { cookie })).status, 403);
});

test('a judge sees everything an admin sees but changes nothing', async () => {
  await createUser({ username: 'judge', password: 'judge-pass-1', role: 'judge' });
  const { cookie } = await login('judge', 'judge-pass-1');
  const any = await M.Case.findOne();
  for (const p of ['/api/cases', '/api/stats', '/api/villages', '/api/trends', '/api/alerts', '/api/chats', `/api/cases/${any._id}`]) {
    assert.equal((await req(p, { cookie })).status, 200, p);
  }
  assert.ok((await req('/api/cases', { cookie })).body.every((c) => c.farmerPhone === '' || c.farmerPhone.startsWith('••••')), 'phones stay masked');
  for (const p of ['/api/users', '/api/Users', '/API/users', '/api/users/']) assert.equal((await req(p, { cookie })).status, 403, `no accounts list: ${p}`);
  assert.equal((await req('/api/users', { method: 'POST', cookie, body: { username: 'x1', role: 'admin' } })).status, 403);
  assert.equal((await req('/demo/reset', { method: 'POST', cookie })).status, 403, 'no demo reset');
  const pw = await req('/api/auth/password', { method: 'POST', cookie, body: { currentPassword: 'judge-pass-1', newPassword: 'other-pass-99' } });
  assert.equal(pw.status, 403, 'cannot change the shared password');
  assert.equal((await login('judge', 'judge-pass-1')).status, 200, 'the shared password still works');
});

test('a dairy can only verify proofs', async () => {
  const { cookie } = await login('dairy', 'dairy-pass-1');
  for (const p of ['/api/cases', '/api/stats', '/api/villages', '/api/trends', '/api/users']) {
    assert.equal((await req(p, { cookie })).status, 403, p);
  }
  const proof = await M.Treatment.findOne({ proofCode: { $ne: null } });
  assert.equal((await req(`/api/verify/${proof.proofCode}`, { cookie })).body.status, 'CLEAN');
});

test('admins manage users: create (password shown once), list (never passwords), switch off, reset', async () => {
  const { cookie } = await login('admin', 'admin-pass-1');
  const made = await req('/api/users', { method: 'POST', cookie, body: { username: 'drkumar', role: 'vet', village: 'Bidadi', name: 'Dr Kumar' } });
  assert.equal(made.status, 201);
  assert.ok(made.body.password.length >= 12, 'a random password is generated and shown once');
  assert.equal((await login('drkumar', made.body.password)).status, 200);

  const list = (await req('/api/users', { cookie })).body;
  assert.ok(list.some((u) => u.username === 'drkumar'));
  assert.ok(!JSON.stringify(list).includes('password'), 'no password data in the list');

  assert.equal((await req('/api/users', { method: 'POST', cookie, body: { username: 'x', role: 'vet' } })).status, 400, 'bad input refused');
  assert.match((await req('/api/users', { method: 'POST', cookie, body: { username: 'drnew', role: 'vet', village: 'Nowhere' } })).body.error, /village/);

  const off = await req(`/api/users/${made.body.user.id}/active`, { method: 'POST', cookie, body: { active: false } });
  assert.equal(off.body.user.active, false);
  assert.equal((await login('drkumar', made.body.password)).status, 401, 'switched-off account cannot sign in');
  const self = await M.DashboardUser.findOne({ username: 'admin' });
  assert.equal((await req(`/api/users/${self._id}/active`, { method: 'POST', cookie, body: { active: false } })).status, 400, 'cannot lock yourself out');

  const reset = await req(`/api/users/${made.body.user.id}/password`, { method: 'POST', cookie, body: {} });
  assert.ok(reset.body.password);
  const vet = await login('drrao', 'vet-pass-123');
  assert.equal((await req('/api/users', { cookie: vet.cookie })).status, 403, 'only admins manage users');
});

test('forgot password: the admins see the request; a new password clears it; usernames cannot be probed', async () => {
  const forgot = (username) => req('/api/auth/forgot', { method: 'POST', body: { username } });
  const known = await forgot('DrRao');
  const unknown = await forgot('nobody');
  assert.equal(known.status, 200);
  assert.deepEqual(known, unknown, 'same answer for a username that does not exist');

  const { cookie } = await login('admin', 'admin-pass-1');
  const vet = async () => (await req('/api/users', { cookie })).body.find((u) => u.username === 'drrao');
  assert.ok((await vet()).resetRequestedAt, 'the admin sees who asked');
  assert.equal((await login('drrao', 'vet-pass-123')).status, 200, 'asking does not change the password');
  assert.equal((await vet()).resetRequestedAt, null, 'signing in clears the request');

  await forgot('drrao');
  const made = await req(`/api/users/${(await vet()).id}/password`, { method: 'POST', cookie, body: {} });
  assert.equal((await vet()).resetRequestedAt, null, 'a new password clears the request');
  assert.equal((await login('drrao', made.body.password)).status, 200);

  await forgot('drrao');
  await forgot('drrao');
  assert.equal((await forgot('drrao')).status, 429, 'cannot be sent again and again');
});

test('an admin removes an account only after switching it off', async () => {
  const { cookie } = await login('admin', 'admin-pass-1');
  const vet = await M.DashboardUser.findOne({ username: 'drrao' });
  const vetCookie = (await login('drrao', 'vet-pass-123')).cookie;
  const remove = (c = cookie, id = vet._id) => req(`/api/users/${id}`, { method: 'DELETE', cookie: c });
  assert.equal((await remove('')).status, 401);
  assert.equal((await remove(vetCookie)).status, 403, 'only admins');
  assert.equal((await remove()).status, 409, 'still switched on');
  await req(`/api/users/${vet._id}/active`, { method: 'POST', cookie, body: { active: false } });
  assert.equal((await remove()).status, 200);
  assert.equal(await M.DashboardUser.exists({ _id: vet._id }), null);
  assert.equal((await req('/api/auth/me', { cookie: vetCookie })).status, 401, 'their session stops working');
  assert.equal((await remove()).status, 404);
  assert.equal((await remove(cookie, (await M.DashboardUser.findOne({ username: 'admin' }))._id)).status, 409, 'not your own account');
});

test('anyone signed in changes their own password (needs the current one)', async () => {
  const { cookie } = await login('drrao', 'vet-pass-123');
  const change = (body, c = cookie) => req('/api/auth/password', { method: 'POST', cookie: c, body });
  assert.equal((await change({ currentPassword: 'x', newPassword: 'new-pass-456' }, '')).status, 401, 'signed out: no');
  assert.match((await change({ currentPassword: 'wrong-one', newPassword: 'new-pass-456' })).body.error, /current password/);
  assert.match((await change({ currentPassword: 'vet-pass-123', newPassword: 'short' })).body.error, /at least 8/);
  assert.equal((await change({ currentPassword: 'vet-pass-123', newPassword: 'new-pass-456' })).status, 200);
  assert.equal((await login('drrao', 'vet-pass-123')).status, 401, 'the old password stops working');
  assert.equal((await login('drrao', 'new-pass-456')).status, 200, 'the new one works');
  resetLoginLimits();
});

test('cases rising: the rule, checked by hand', async () => {
  await clearDb();
  const now = new Date('2026-12-02T12:00:00Z');
  const f = await M.Farmer.create({ phone: '919800000001', village: 'Hosahalli' });
  const a = await M.Animal.create({ farmer: f._id, type: 'cattle' });
  const add = (village, sign, daysAgo, n) => Promise.all(Array.from({ length: n }, () =>
    M.Case.create({ farmer: f._id, animal: a._id, village, signCategory: sign, openedAt: new Date(now.getTime() - daysAgo * DAY) })));
  await add('Hosahalli', 'FEVER', 2, 3); // 3 this week, 0 last week -> RISING
  await add('Bidadi', 'SKIN', 2, 3); await add('Bidadi', 'SKIN', 10, 2); // 3 vs 2 -> not double -> not rising
  await add('Magadi', 'LOOSE_DUNG', 1, 6); await add('Magadi', 'LOOSE_DUNG', 9, 1); // 6 vs 1 -> RISING_FAST
  await add('Kanakapura', 'UDDER', 3, 2); // only 2 -> below the minimum
  await add('Kanakapura', 'BLEEDING', 20, 9); // too old

  const t = await computeTrends({ now });
  const find = (v, s) => t.items.find((i) => i.village === v && i.sign === s);
  assert.equal(find('Hosahalli', 'FEVER')?.level, 'RISING');
  assert.equal(find('Hosahalli', 'FEVER').recent, 3);
  assert.equal(find('Hosahalli', 'FEVER').changePct, null, 'none last week');
  assert.equal(find('Bidadi', 'SKIN'), undefined);
  assert.equal(find('Magadi', 'LOOSE_DUNG')?.level, 'RISING_FAST');
  assert.equal(find('Magadi', 'LOOSE_DUNG').changePct, 500);
  assert.equal(find('Magadi', 'LOOSE_DUNG').daily.length, 2 * TREND_RULE.windowDays);
  assert.equal(find('Magadi', 'LOOSE_DUNG').daily.reduce((s, x) => s + x, 0), 7, 'daily series covers both weeks');
  assert.ok(!t.items.some((i) => i.village === 'Kanakapura'));
  assert.equal(t.items[0].level, 'RISING_FAST', 'fastest first');
  assert.ok(!t.items.some((i) => i.village === 'Hosahalli' && i.sign === null), 'no duplicate village-wide row when one problem explains it');
  assert.deepEqual((await computeTrends({ now, village: 'Hosahalli' })).items.map((i) => i.village), ['Hosahalli']);
});

test('sample data shows the rising fever in Bidadi on the dashboard', async () => {
  const { cookie } = await login('admin', 'admin-pass-1');
  const t = (await req('/api/trends', { cookie })).body;
  assert.ok(t.items.some((i) => i.village === 'Bidadi' && i.sign === 'FEVER'));
  assert.equal(t.rule.minCases, 3);
});
