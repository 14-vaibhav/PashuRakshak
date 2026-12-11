// The server waits for the database instead of crashing, and says why it cannot connect.
import test from 'node:test';
import assert from 'node:assert/strict';
import { connectDb, whyNotConnected } from '../../src/b/db/connect.js';

const atlasRefused = Object.assign(new Error('Could not connect to any servers in your MongoDB Atlas cluster. One common reason is that you\'re trying to access the database from an IP that isn\'t whitelisted.'), { name: 'MongooseServerSelectionError' });

test('Atlas refusing this computer is explained, with the fix', () => {
  assert.match(whyNotConnected(atlasRefused), /allowed list/);
  assert.match(whyNotConnected(new Error('tlsv1 alert internal error ... SSL alert number 80')), /Network Access/);
  assert.match(whyNotConnected(new Error('bad auth : authentication failed')), /username or password/);
  assert.match(whyNotConnected(new Error('querySrv ENOTFOUND _mongodb._tcp.x')), /internet/);
});

test('the server keeps trying until the database answers', async () => {
  let tries = 0;
  const waits = [];
  const conn = await connectDb('mongodb://x', {
    retry: true,
    connect: async () => { if (++tries < 4) throw atlasRefused; },
    sleep: async (ms) => { waits.push(ms); },
  });
  assert.equal(tries, 4);
  assert.ok(conn);
  assert.deepEqual(waits, [5000, 10000, 20000], 'waits a little longer each time');
});

test('the wait never grows past 30 seconds', async () => {
  let tries = 0;
  const waits = [];
  await connectDb('mongodb://x', { retry: true, connect: async () => { if (++tries < 7) throw atlasRefused; }, sleep: async (ms) => { waits.push(ms); } });
  assert.equal(Math.max(...waits), 30000);
});

test('scripts stop at the first failure instead of waiting for ever', async () => {
  await assert.rejects(connectDb('mongodb://x', { connect: async () => { throw atlasRefused; } }), /whitelisted/);
});
