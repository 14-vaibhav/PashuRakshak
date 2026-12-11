// The dashboard's emergency panel and impact numbers: real times and real counts only.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startDb, stopDb, clearDb, recordingScheduler, useTestSalts, testSalt, fakes } from './_setup.js';

const { createApp } = await import('../../src/app.js');
const { handleIncoming } = await import('../../src/b/index.js');
const { seedSampleData } = await import('../../src/b/db/sampleData.js');
const { Case, Farmer } = await import('../../src/b/db/models.js');
const { createUser } = await import('../../src/b/api/auth.js');

let server;
let base;
let cookie = '';
const get = async (p) => (await fetch(base + p, { headers: { cookie } })).json();
const PHONE = '919811100002';
const PARAVET = '919800000077';
let n = 0;
const send = (fields) => handleIncoming({ from: PHONE, id: `wamid.DB${++n}`, timestamp: 1764000000, ...fields });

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
  fakes.outbox.length = 0;
  fakes.unreachable.clear();
  await useTestSalts([testSalt()]);
  await createUser({ username: 'admin', password: 'admin-pass-123', role: 'admin' });
  const r = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin-pass-123' }),
  });
  cookie = r.headers.get('set-cookie').split(';')[0];
});

/** A signed-up farmer with an open case (photo, cow), then an emergency in words. */
async function emergency({ paravet = true } = {}) {
  if (paravet) await Farmer.create({ phone: PARAVET, role: 'paravet', village: 'Hosahalli', language: 'hi' });
  await Farmer.create({ phone: PHONE, language: 'hi', village: 'Hosahalli', consentToShare: true, lastInboundAt: new Date() });
  await send({ type: 'image', mediaId: 'P1' });
  await send({ type: 'list', buttonId: 'ANIMAL_cattle', text: 'Cow' });
  await send({ type: 'text', text: 'my cow is bleeding' });
  return Case.findOne({ outcome: 'ESCALATED' }).lean();
}

test('an emergency records when it came in, when 1962 was sent and when the para-vet was told', async () => {
  const before = Date.now();
  const c = await emergency();
  const { reportedAt, farmerToldAt, paravetToldAt } = c.escalation;
  assert.ok(reportedAt >= new Date(before - 1000));
  assert.ok(farmerToldAt >= reportedAt && paravetToldAt >= farmerToldAt);
  const detail = await get(`/api/cases/${c._id}`);
  assert.ok(detail.case.escalation.farmerToldAt, 'the case page gets the times');
});

test('no para-vet reached: no para-vet time is recorded', async () => {
  const c = await emergency({ paravet: false });
  assert.ok(c.escalation.farmerToldAt);
  assert.equal(c.escalation.paravetToldAt, undefined);
});

test('impact numbers count real cases only, never the sample ones', async () => {
  await seedSampleData();
  const empty = (await get('/api/stats')).impact;
  assert.deepEqual(empty, { farmersHelped: 0, emergencies: 0, timedEmergencies: 0, medianSecondsToHelp: null, milkHeld: 0, unsafeCaught: 0 });
  await emergency();
  const s = (await get('/api/stats')).impact;
  assert.equal(s.farmersHelped, 1);
  assert.equal(s.emergencies, 1);
  assert.equal(s.timedEmergencies, 1);
  assert.ok(s.medianSecondsToHelp >= 0 && s.medianSecondsToHelp < 60);
});
