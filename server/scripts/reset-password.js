// Owned by B. Gives a dashboard user a new random password, for when no admin can sign in.
//   node scripts/reset-password.js --username admin
import mongoose from 'mongoose';
import { config } from '../src/shared/config.js';
import { connectDb } from '../src/b/db/connect.js';
import { DashboardUser } from '../src/b/db/models.js';
import { hashPassword, randomPassword } from '../src/b/api/auth.js';

const i = process.argv.indexOf('--username');
const username = i > -1 ? String(process.argv[i + 1] ?? '').trim().toLowerCase() : '';
if (!username) {
  console.error('Usage: node scripts/reset-password.js --username <name>');
  process.exit(1);
}
const password = randomPassword();
await connectDb(config.mongoUri);
const u = await DashboardUser.findOneAndUpdate({ username }, { $set: await hashPassword(password), $unset: { resetRequestedAt: 1 } });
if (u) console.log(`New password for "${username}" (shown once, keep it safe): ${password}`);
else console.error(`No account called "${username}"`);
await mongoose.disconnect();
process.exit(u ? 0 : 1);
