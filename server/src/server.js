// Owned by B. Entry point: npm start / npm run dev.
import { config, assertConfig } from './shared/config.js';
import { connectDb } from './b/db/connect.js';
import { loadSalts } from './b/safety/checkMedicine.js';
import { startScheduler } from './b/scheduler/agenda.js';
import { createApp } from './app.js';

assertConfig();
await connectDb(config.mongoUri);
loadSalts();
await startScheduler();
createApp().listen(config.port, () => console.log(`PashuRakshak server on http://localhost:${config.port}`));
