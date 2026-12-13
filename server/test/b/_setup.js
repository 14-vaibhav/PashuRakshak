// Test helper (not a test file). In-memory MongoDB + B's fakes for A + a recording scheduler.
// Import this FIRST in a test file: it sets USE_FAKE_A before any app module loads.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.USE_FAKE_A = 'true';

const { MongoMemoryServer } = await import('mongodb-memory-server');
const mongoose = (await import('mongoose')).default;
const { useScheduler } = await import('../../src/b/scheduler/agenda.js');
const fakes = await import('../../src/b/fakes/personA.fake.js');
fakes.useStandInFirstAid(); // tests check B's wiring with fixed stand-in entries (the real library is tested by A)

let mongo = null;

export async function startDb() {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  const models = await import('../../src/b/db/models.js');
  await Promise.all(Object.values(models).filter((m) => m?.syncIndexes).map((m) => m.syncIndexes()));
}

export async function stopDb() {
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
}

export async function clearDb() {
  const { collections } = mongoose.connection;
  await Promise.all(Object.values(collections).map((c) => c.deleteMany({})));
}

/** Records every schedule/now/cancel call instead of touching Agenda. */
export function recordingScheduler() {
  const rec = { scheduled: [], ran: [], cancelled: [] };
  useScheduler({
    schedule: async (when, name, data) => { rec.scheduled.push({ when, name, data }); },
    now: async (name, data) => { rec.ran.push({ name, data }); },
    cancel: async (query) => { rec.cancelled.push(query); return 0; },
  });
  return rec;
}

/** Writes test-only salt rows (NOT real safety data) and loads them into checkMedicine. */
export async function useTestSalts(rows) {
  const { loadSalts } = await import('../../src/b/safety/checkMedicine.js');
  const file = path.join(os.tmpdir(), `test-salts-${process.pid}-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify(rows));
  loadSalts(file);
}

const all = { cattle: true, buffalo: true, goat: true, sheep: true, pig: true, poultry: true };
export const testSalt = (over = {}) => ({
  saltId: 'SALT-0001', name: 'Test salt', allowed: all, banned: false,
  withdrawal: { milkDays: 3, meatDays: 14, eggDays: null }, vetChecked: true, ...over,
});

fakes.setFakeLogging(false);
// Questions read aloud are off in most tests (they check the buttons); the voice tests switch it on.
const { voiceQuestions } = await import('../../src/b/receptionist/messages.js');
voiceQuestions.on = false;
export { fakes, mongoose, voiceQuestions };
