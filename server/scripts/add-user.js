// Owned by B. Creates a dashboard user from the command line (the first admin is made this way).
//   node scripts/add-user.js --username aaryan --role admin
//   node scripts/add-user.js --username drrao --role vet --village Hosahalli --name "Dr Rao"
//   node scripts/add-user.js --username dairy1 --role dairy --password "chosen-password"
// Without --password a random one is generated and printed ONCE. Roles: admin, vet, department, dairy.
import mongoose from 'mongoose';
import { config } from '../src/shared/config.js';
import { connectDb } from '../src/b/db/connect.js';
import { createUser, randomPassword } from '../src/b/api/auth.js';

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
};

const username = arg('username');
const role = arg('role');
if (!username || !role) {
  console.error('Usage: node scripts/add-user.js --username <name> --role <admin|vet|department|dairy> [--village <name>] [--name "<full name>"] [--password <password>]');
  process.exit(1);
}
const password = arg('password') ?? randomPassword();

await connectDb(config.mongoUri);
try {
  const u = await createUser({ username, password, role, village: arg('village'), name: arg('name') });
  console.log(`Created ${u.role} "${u.username}"${u.village ? ` for ${u.village}` : ''}.`);
  if (!arg('password')) console.log(`Password (shown once, keep it safe): ${password}`);
} catch (err) {
  console.error(`Could not create the user: ${err.message}`);
  process.exitCode = 1;
}
await mongoose.disconnect();
