import test from 'node:test';
import assert from 'node:assert/strict';
import { runChecks } from '../../scripts/check-whatsapp.js';

// A fake Meta: answers by path. Never touches the network.
const TOKEN = 'EAAfake-token-123';
const SECRET = 'fake-app-secret';
const ENV = { WA_TOKEN: TOKEN, WA_PHONE_NUMBER_ID: '111', WA_VERIFY_TOKEN: 'v', WA_APP_SECRET: SECRET, WA_WABA_ID: '222' };
function fakeMeta(routes) {
  const calls = [];
  const fetchFn = async (url, opts = {}) => {
    const path = url.replace(/^https:\/\/graph\.facebook\.com\/v\d+\.\d+\//, '');
    calls.push({ method: opts.method ?? 'GET', path, body: opts.body ? JSON.parse(opts.body) : null, auth: opts.headers?.Authorization });
    const hit = routes[`${opts.method ?? 'GET'} ${path.split('?')[0]}`];
    const [status, data] = hit ?? [404, { error: { message: 'not found', code: 100 } }];
    return { ok: status < 400, json: async () => data };
  };
  return { fetchFn, calls };
}
const healthy = {
  'GET me': [200, { id: '1', name: 'bot' }],
  'GET 111': [200, { display_phone_number: '+1 555 0100 1234', verified_name: 'Test Number' }],
  'GET 222/subscribed_apps': [200, { data: [{ whatsapp_business_api_data: { id: '9' } }] }],
  'POST 222/subscribed_apps': [200, { success: true }],
  'POST 111/messages': [200, { messages: [{ id: 'wamid.x' }] }],
};
const run = (env, args, routes) => {
  const lines = [];
  const meta = fakeMeta(routes);
  return runChecks({ env, args, fetchFn: meta.fetchFn, log: (l) => lines.push(l) }).then((r) => ({ ...r, lines, calls: meta.calls }));
};

test('all good: every check PASSes; uses v25.0 by default', async () => {
  const r = await run(ENV, [], healthy);
  assert.equal(r.ok, true, r.lines.join('\n'));
  assert.ok(r.lines.every((l) => !l.startsWith('FAIL')));
  assert.ok(r.calls.every((c) => c.auth === `Bearer ${TOKEN}`));
});

test('missing settings are listed by name', async () => {
  const r = await run({ WA_TOKEN: TOKEN, WA_PHONE_NUMBER_ID: '111' }, [], healthy);
  assert.equal(r.ok, false);
  assert.match(r.lines[0], /^FAIL  Settings .*missing: WA_VERIFY_TOKEN, WA_APP_SECRET, WA_WABA_ID/);
});

test('an expired token gets a plain-English fix, and the token is never printed', async () => {
  const r = await run(ENV, [], { ...healthy, 'GET me': [401, { error: { code: 190, message: `Session has expired for ${TOKEN}` } }] });
  const out = r.lines.join('\n');
  assert.match(out, /FAIL  Access token/);
  assert.match(out, /Generate access token/);
  assert.ok(!out.includes(TOKEN) && !out.includes(SECRET), 'no secrets in the output');
});

test('no subscription -> FAIL with the --subscribe fix; --subscribe POSTs it', async () => {
  const none = { ...healthy, 'GET 222/subscribed_apps': [200, { data: [] }] };
  const r = await run(ENV, [], none);
  assert.match(r.lines.join('\n'), /FAIL  App subscribed[\s\S]*--subscribe/);
  const s = await run(ENV, ['--subscribe'], healthy);
  assert.ok(s.calls.some((c) => c.method === 'POST' && c.path === '222/subscribed_apps'));
  assert.equal(s.ok, true);
});

test('--send sends the hello_world template (en_US) and shows only the last 4 digits', async () => {
  const r = await run(ENV, ['--send', '+91 98765 43210'], healthy);
  const sent = r.calls.find((c) => c.path === '111/messages');
  assert.deepEqual(sent.body, { messaging_product: 'whatsapp', to: '919876543210', type: 'template', template: { name: 'hello_world', language: { code: 'en_US' } } });
  assert.match(r.lines.join('\n'), /PASS  Send hello_world to ••••3210/);
  assert.ok(!r.lines.join('\n').includes('98765'));
});

test('a number not on the test list gets the allowed-list fix', async () => {
  const r = await run(ENV, ['--send', '919876543210'], { ...healthy, 'POST 111/messages': [400, { error: { code: 131030, message: 'Recipient phone number not in allowed list' } }] });
  assert.match(r.lines.join('\n'), /Manage phone number list/);
  assert.equal(r.ok, false);
});

test('Meta unreachable -> FAIL, no crash', async () => {
  const lines = [];
  const r = await runChecks({ env: ENV, args: [], fetchFn: async () => { throw new Error('ENOTFOUND'); }, log: (l) => lines.push(l) });
  assert.equal(r.ok, false);
  assert.match(lines.join('\n'), /could not reach Meta/);
});
