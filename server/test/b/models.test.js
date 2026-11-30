// B3 record room: models and helpers against an in-memory MongoDB.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startDb, stopDb, clearDb } from './_setup.js';

const { findOrCreateFarmer, createCase, addTreatment, getPassbook } = await import('../../src/b/index.js');
const { Farmer, Animal, CheckIn } = await import('../../src/b/db/models.js');
const { seedSampleData, resetDemoData } = await import('../../src/b/db/sampleData.js');

before(startDb);
after(stopDb);
beforeEach(clearDb);

test('findOrCreateFarmer upserts and never overwrites language/village with undefined', async () => {
  const a = await findOrCreateFarmer('919800000001', { language: 'kn', village: 'Hosahalli' });
  assert.equal(a.language, 'kn');
  const b = await findOrCreateFarmer('919800000001');
  assert.equal(String(b._id), String(a._id));
  assert.equal(b.language, 'kn');
  assert.equal(b.village, 'Hosahalli');
  assert.equal(b.convState, 'IDLE');
  assert.equal(await Farmer.countDocuments(), 1);
});

test('createCase reuses the animal of that type and name, and copies the village', async () => {
  const farmer = await findOrCreateFarmer('919800000002', { village: 'Bidadi' });
  const one = await createCase({ farmer, animalType: 'cattle', animalName: 'Gauri' });
  const two = await createCase({ farmer, animalType: 'cattle', animalName: 'Gauri', signCategory: 'FEVER' });
  assert.equal(String(one.animal._id), String(two.animal._id));
  assert.equal(two.case.village, 'Bidadi');
  assert.equal(two.case.status, 'OPEN');
  assert.equal(await Animal.countDocuments(), 1);
  await assert.rejects(() => createCase({ farmer, animalType: 'horse' }));
});

test('addTreatment sets withdrawalEndsAt only when milk days are known', async () => {
  const farmer = await findOrCreateFarmer('919800000003');
  const { case: c } = await createCase({ farmer, animalType: 'buffalo' });
  const givenAt = new Date('2026-12-01T10:00:00Z');
  const t = await addTreatment(c._id, { saltIds: ['SALT-0001'], verdict: 'SAFE', reasons: [], waitingDays: { milk: 3, meat: 14, egg: null }, givenAt });
  assert.equal(t.withdrawalEndsAt.toISOString(), '2026-12-04T10:00:00.000Z');
  const u = await addTreatment(c._id, { saltIds: ['SALT-0009'], verdict: 'NOT_IN_LIST', reasons: [], waitingDays: null });
  assert.equal(u.withdrawalEndsAt, undefined);
});

test('getPassbook returns every case with treatments and check-ins, newest first', async () => {
  const farmer = await findOrCreateFarmer('919800000004');
  const old = await createCase({ farmer, animalType: 'goat', animalName: 'Chhoti', openedAt: new Date('2026-10-01') });
  const neu = await createCase({ farmer, animalType: 'goat', animalName: 'Chhoti', openedAt: new Date('2026-11-20') });
  await addTreatment(neu.case._id, { saltIds: ['SALT-0001'], verdict: 'SAFE', reasons: [], waitingDays: null });
  await CheckIn.create({ case: neu.case._id, kind: 'DAY3', dueAt: new Date(), answer: 'SAME' });
  const pb = await getPassbook(neu.animal._id);
  assert.equal(pb.cases.length, 2);
  assert.equal(String(pb.cases[0].case._id), String(neu.case._id));
  assert.equal(String(pb.cases[1].case._id), String(old.case._id));
  assert.equal(pb.cases[0].treatments.length, 1);
  assert.equal(pb.cases[0].checkIns[0].answer, 'SAME');
  assert.equal(pb.farmer.phone, '919800000004');
});

test('seed creates ~20 sample cases; reset keeps live farmers but clears their cases', async () => {
  const r = await seedSampleData();
  assert.equal(r.cases, 20);
  const live = await findOrCreateFarmer('919811111111', { language: 'kn', village: 'Hosahalli' });
  await createCase({ farmer: live, animalType: 'cattle' });
  await resetDemoData();
  const kept = await Farmer.findById(live._id);
  assert.equal(kept.language, 'kn');
  assert.equal(await Animal.countDocuments({ farmer: live._id }), 0);
});
