import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

const { checkVillageAlert, _deps } = await import('../../src/a/watchtower/checkVillageAlert.js');
const { Case, Farmer, Animal, Alert } = await import('../../src/b/db/models.js');
const { getSentence } = await import('../../src/b/index.js');

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-10T10:00:00Z');
const VILLAGE = 'Hosahalli';

// Fake WhatsApp: records every message instead of sending it.
let sent = [];
let failFor = new Set();
_deps.sendText = async (to, text) => {
  if (failFor.has(to)) throw new Error('HTTP 400: recipient not allowed');
  sent.push({ to, text });
  return 'wamid.FAKE';
};

let mongo;
let farmer;
let animal;

test.before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});
test.after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});
test.beforeEach(async () => {
  await Promise.all([Case.deleteMany({}), Farmer.deleteMany({}), Animal.deleteMany({}), Alert.deleteMany({})]);
  sent = [];
  failFor = new Set();
  farmer = await Farmer.create({ phone: '919800000001', village: VILLAGE, language: 'hi', role: 'farmer' });
  await Farmer.create({ phone: '919800000002', village: VILLAGE, language: 'kn', role: 'farmer' });
  await Farmer.create({ phone: '919800000003', village: VILLAGE, language: 'hi', role: 'paravet' });
  await Farmer.create({ phone: '919800000004', village: 'Elsewhere', language: 'hi', role: 'farmer' });
  animal = await Animal.create({ farmer: farmer._id, type: 'cattle' });
});

const addCase = (o = {}) =>
  Case.create({ farmer: farmer._id, animal: animal._id, village: VILLAGE, signCategory: 'FEVER', openedAt: NOW, ...o });
const check = (o = {}) => checkVillageAlert({ village: VILLAGE, signCategory: 'FEVER', at: NOW, ...o });

test('2 cases: no alert; 3rd case: alert; 4th case: no second alert', async () => {
  await addCase({ openedAt: new Date(NOW - 2 * DAY) });
  await addCase({ openedAt: new Date(NOW - 1 * DAY) });
  assert.deepEqual(await check(), { alert: null, count: 2 });
  assert.equal(sent.length, 0);

  await addCase();
  const third = await check();
  assert.equal(third.count, 3);
  assert.ok(third.alert, 'alert raised at 3 cases');
  assert.equal(third.alert.village, VILLAGE);
  assert.equal(third.alert.signCategory, 'FEVER');
  assert.equal(third.alert.caseCount, 3);
  assert.equal(third.alert.caseIds.length, 3);
  assert.equal(third.alert.windowEnd.getTime(), NOW.getTime());
  assert.equal(third.alert.windowStart.getTime(), NOW.getTime() - 7 * DAY);
  assert.ok(third.alert.sentAt instanceof Date);

  await addCase();
  const fourth = await check({ at: new Date(NOW.getTime() + 60 * 1000) });
  assert.deepEqual(fourth, { alert: null, count: 4 });
  assert.equal(await Alert.countDocuments(), 1);
});

test('farmers get ALERT_NEIGHBOUR, paravets ALERT_VET, other villages nothing', async () => {
  await addCase();
  await addCase();
  await addCase();
  const { alert } = await check();
  const byPhone = Object.fromEntries(sent.map((m) => [m.to, m.text]));
  assert.deepEqual(Object.keys(byPhone).sort(), ['919800000001', '919800000002', '919800000003']);
  assert.equal(byPhone['919800000001'], getSentence('ALERT_NEIGHBOUR', 'hi', { village: VILLAGE }));
  assert.equal(byPhone['919800000002'], getSentence('ALERT_NEIGHBOUR', 'kn', { village: VILLAGE }));
  assert.equal(byPhone['919800000003'], getSentence('ALERT_VET', 'hi', { village: VILLAGE, count: 3 }));
  assert.deepEqual([...alert.notifiedPhones].sort(), ['919800000001', '919800000002', '919800000003']);
  const saved = await Alert.findById(alert._id).lean();
  assert.equal(saved.notifiedPhones.length, 3);
});

test('force raises an alert below the threshold (farmer tapped OTHERS_SICK)', async () => {
  await addCase();
  const r = await check({ force: true });
  assert.equal(r.count, 1);
  assert.ok(r.alert);
  assert.equal(r.alert.caseCount, 1);
  assert.deepEqual(await check({ force: true }), { alert: null, count: 1 }, 'still only once per window');
});

test('only cases inside the 7-day window, same village and same sign, are counted', async () => {
  await addCase({ openedAt: new Date(NOW - 8 * DAY) }); // too old
  await addCase({ openedAt: new Date(NOW - 7 * DAY) }); // exactly 7 days: outside
  await addCase({ openedAt: new Date(NOW.getTime() + DAY) }); // after "at"
  await addCase({ signCategory: 'LOOSE_DUNG' }); // other sign
  await addCase({ village: 'Elsewhere' }); // other village
  await addCase({ openedAt: new Date(NOW - 6 * DAY) }); // counts
  await addCase(); // counts
  assert.deepEqual(await check(), { alert: null, count: 2 });
});

test('a new alert is allowed once the old one is out of the window', async () => {
  for (let i = 0; i < 3; i++) await addCase({ openedAt: new Date(NOW - 20 * DAY) });
  const old = await check({ at: new Date(NOW - 20 * DAY) });
  assert.ok(old.alert);
  for (let i = 0; i < 3; i++) await addCase();
  const fresh = await check();
  assert.ok(fresh.alert, 'old alert ended 20 days ago, so a new one is raised');
  assert.equal(fresh.count, 3);
  assert.equal(await Alert.countDocuments(), 2);
});

test('one failed send does not stop the others and is not stored as notified', async () => {
  failFor.add('919800000002');
  for (let i = 0; i < 3; i++) await addCase();
  const { alert } = await check();
  assert.deepEqual([...alert.notifiedPhones].sort(), ['919800000001', '919800000003']);
});

test('SMS / IVR farmers are not sent WhatsApp messages', async () => {
  await Farmer.create({ phone: '919800000005', village: VILLAGE, role: 'farmer', channel: 'sms' });
  for (let i = 0; i < 3; i++) await addCase();
  await check();
  assert.ok(!sent.some((m) => m.to === '919800000005'));
});

test('alert text is a fixed sentence and never names a disease', async () => {
  for (let i = 0; i < 3; i++) await addCase();
  await check();
  for (const m of sent) assert.match(m.text, /possible/i);
});

test('programming mistakes throw RangeError', async () => {
  await assert.rejects(checkVillageAlert({ village: '', signCategory: 'FEVER' }), RangeError);
  await assert.rejects(checkVillageAlert({ village: VILLAGE, signCategory: 'ANTHRAX' }), RangeError);
  await assert.rejects(checkVillageAlert({ village: VILLAGE, signCategory: 'FEVER', at: 'not a date' }), RangeError);
});

// ---- 5 km cluster -------------------------------------------------------------------------------
// Hosahalli plus a village ~2.5 km away (Nearpur) and one ~15 km away (Farpur).
const { distanceKm } = await import('../../src/a/watchtower/checkVillageAlert.js');
const TEST_VILLAGES = [
  { name: VILLAGE, lat: 12.72, lng: 77.28 },
  { name: 'Nearpur', lat: 12.74, lng: 77.29 },
  { name: 'Farpur', lat: 12.8, lng: 77.39 },
];
const realLoadVillages = _deps.loadVillages;
const withTestVillages = async (fn) => {
  _deps.loadVillages = () => TEST_VILLAGES;
  try {
    await fn();
  } finally {
    _deps.loadVillages = realLoadVillages;
  }
};

test('distanceKm: the test villages are about 2.5 km and 15 km apart', () => {
  assert.ok(Math.abs(distanceKm(TEST_VILLAGES[0], TEST_VILLAGES[1]) - 2.5) < 0.3);
  assert.ok(distanceKm(TEST_VILLAGES[0], TEST_VILLAGES[2]) > 14);
  assert.equal(distanceKm(TEST_VILLAGES[0], TEST_VILLAGES[0]), 0);
});

test('cases in a village within 5 km count; a village 15 km away does not', () => withTestVillages(async () => {
  await addCase();
  await addCase({ village: 'Nearpur' });
  await addCase({ village: 'Farpur' });
  assert.deepEqual(await check(), { alert: null, count: 2 });
  await addCase({ village: 'Nearpur' });
  const r = await check();
  assert.equal(r.count, 3);
  assert.ok(r.alert, 'alert from cases spread over two nearby villages');
  assert.deepEqual([...r.alert.villages].sort(), ['Hosahalli', 'Nearpur']);
}));

test('a case placed by a shared location counts by where it is, not its village name', () => withTestVillages(async () => {
  await addCase();
  await addCase();
  await addCase({ village: 'Farpur', location: { lat: 12.725, lng: 77.285 } }); // Farpur farmer, standing near Hosahalli
  await addCase({ village: VILLAGE, location: { lat: 12.8, lng: 77.39 } }); // Hosahalli farmer, standing 15 km away
  assert.equal((await check()).count, 3);
}));

test('nearby villages get ALERT_NEARBY, the village ALERT_NEIGHBOUR, far villages nothing', () => withTestVillages(async () => {
  await Farmer.create({ phone: '919800000010', village: 'Nearpur', language: 'hi', role: 'farmer' });
  await Farmer.create({ phone: '919800000011', village: 'Nearpur', language: 'hi', role: 'paravet' });
  await Farmer.create({ phone: '919800000012', village: 'Farpur', language: 'hi', role: 'farmer' });
  await Farmer.create({ phone: '919800000013', village: 'Farpur', language: 'hi', role: 'farmer', location: { lat: 12.73, lng: 77.28 } });
  for (let i = 0; i < 3; i++) await addCase();
  await check();
  const byPhone = Object.fromEntries(sent.map((m) => [m.to, m.text]));
  assert.equal(byPhone['919800000001'], getSentence('ALERT_NEIGHBOUR', 'hi', { village: VILLAGE }));
  assert.equal(byPhone['919800000010'], getSentence('ALERT_NEARBY', 'hi', { village: VILLAGE }));
  assert.equal(byPhone['919800000011'], getSentence('ALERT_VET', 'hi', { village: VILLAGE, count: 3 }));
  assert.equal(byPhone['919800000013'], getSentence('ALERT_NEARBY', 'hi', { village: VILLAGE }), 'shared location 1 km away');
  assert.ok(!('919800000012' in byPhone), '15 km away: not told');
  assert.ok(!('919800000004' in byPhone), 'village without coordinates: not told');
}));

test('one alert per cluster: the nearby village does not raise its own', () => withTestVillages(async () => {
  for (let i = 0; i < 3; i++) await addCase();
  assert.ok((await check()).alert);
  await addCase({ village: 'Nearpur' });
  assert.deepEqual(await check({ village: 'Nearpur' }), { alert: null, count: 4 });
  assert.equal(await Alert.countDocuments(), 1);
}));
