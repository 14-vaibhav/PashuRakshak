// Owned by B. `npm run seed`: replaces the sample data (isSample: true) for the dashboard and demo.
// Optional: `npm run seed -- --paravet 919876543210` makes that real phone the demo village's para-vet,
// so escalations and case summaries arrive on a real WhatsApp during the demo.
import mongoose from 'mongoose';
import { config } from '../src/shared/config.js';
import { connectDb } from '../src/b/db/connect.js';
import { clearSampleData, seedSampleData } from '../src/b/db/sampleData.js';

const i = process.argv.indexOf('--paravet');
const paravetPhone = i > -1 ? process.argv[i + 1]?.replace(/\D/g, '') : undefined;

await connectDb(config.mongoUri);
await clearSampleData();
const r = await seedSampleData({ paravetPhone });
console.log(`Seeded ${r.cases} sample cases across ${r.villages} villages${paravetPhone ? `; para-vet ${paravetPhone}` : ''}`);
await mongoose.disconnect();
