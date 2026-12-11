// Owned by B. Entry point: npm start / npm run dev.
import fs from 'node:fs';
import path from 'node:path';
import { config, assertConfig } from './shared/config.js';
import { connectDb } from './b/db/connect.js';
import { loadSalts } from './b/safety/checkMedicine.js';
import { startScheduler } from './b/scheduler/agenda.js';
import { unreviewedSentenceKeys } from './b/db/validateData.js';
import { REVIEWED as DANGER_WORDS_REVIEWED } from './b/safety/dangerWords.js';
import { createApp } from './app.js';
import { DashboardUser } from './b/db/models.js';

assertConfig();
await connectDb(config.mongoUri, { retry: true }); // never crashes on a database that is not answering yet
const salts = loadSalts();
const checked = [...salts.values()].filter((s) => s.vetChecked === true).length;
console.log(`Salts loaded: ${salts.size} (${checked} vet-checked)`);
if (checked === 0) console.warn('WARNING: no vet-checked salts yet, so every verdict is NOT_IN_LIST');

const sentencesFile = path.join(config.paths.data, 'sentences.json');
if (fs.existsSync(sentencesFile)) {
  const unreviewed = unreviewedSentenceKeys(JSON.parse(fs.readFileSync(sentencesFile, 'utf8')));
  if (unreviewed.length) console.warn(`WARNING: ${unreviewed.length} sentences are not vet-reviewed yet (data/sentences.json)`);
}
if (!DANGER_WORDS_REVIEWED) console.warn('WARNING: the danger-word list is not vet-reviewed yet (src/b/safety/dangerWords.js)');
if (config.useFakeA) console.log("Using B's fakes for Person A's functions (USE_FAKE_A=true)");
if (!(await DashboardUser.exists({ role: 'admin', active: true }))) {
  console.warn('WARNING: no dashboard admin yet. Create one: node scripts/add-user.js --username <name> --role admin');
}

await startScheduler();
createApp().listen(config.port, () => console.log(`PashuRakshak server on http://localhost:${config.port}`));
