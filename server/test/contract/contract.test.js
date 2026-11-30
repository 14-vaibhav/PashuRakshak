// Shared contract test. Owned jointly. Both people run this before every push:
//   npm run test:contract              (real A + real B)
//   USE_FAKE_A=true npm run test:contract   (B's fakes for A)
import test from 'node:test';
import assert from 'node:assert/strict';
import { MESSAGE_TYPES, VERDICTS, EXPIRY_PATTERN, ID_PATTERNS } from '../../src/shared/constants.js';

const A = await import('../../src/integration/personA.js');
const B = await import('../../src/b/index.js');

const A_FUNCS = [
  'createWebhookRouter', 'parseIncoming', 'downloadMedia', 'sendText', 'sendButtons', 'sendList',
  'sendAudio', 'readLabel', 'matchProduct', 'transcribe', 'speak', 'checkVillageAlert',
];
const B_FUNCS = [
  'checkMedicine', 'findOrCreateFarmer', 'createCase', 'addTreatment', 'getPassbook', 'handleIncoming', 'getSentence',
];

test('A exports every contract function', () => {
  for (const name of A_FUNCS) assert.equal(typeof A[name], 'function', `A is missing ${name}()`);
});

test('B exports every contract function', () => {
  for (const name of B_FUNCS) assert.equal(typeof B[name], 'function', `B is missing ${name}()`);
});

const wrap = (message) => ({ entry: [{ changes: [{ value: { messages: [message] } }] }] });
const base = { from: '919876543210', id: 'wamid.1', timestamp: '1764000000' };

test('parseIncoming: text, image, audio, button, list, status-only', () => {
  const t = A.parseIncoming(wrap({ ...base, type: 'text', text: { body: 'hello' } }));
  assert.deepEqual(t, { from: '919876543210', id: 'wamid.1', timestamp: 1764000000, type: 'text', text: 'hello' });

  const img = A.parseIncoming(wrap({ ...base, type: 'image', image: { id: 'MEDIA1' } }));
  assert.equal(img.type, 'image');
  assert.equal(img.mediaId, 'MEDIA1');

  const aud = A.parseIncoming(wrap({ ...base, type: 'audio', audio: { id: 'MEDIA2', voice: true } }));
  assert.equal(aud.type, 'audio');
  assert.equal(aud.mediaId, 'MEDIA2');

  const btn = A.parseIncoming(wrap({
    ...base, type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'CHECKIN_SAME', title: 'Same' } },
  }));
  assert.equal(btn.type, 'button');
  assert.equal(btn.buttonId, 'CHECKIN_SAME');
  assert.equal(btn.text, 'Same');

  const list = A.parseIncoming(wrap({
    ...base, type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'ANIMAL_goat', title: 'Goat' } },
  }));
  assert.equal(list.type, 'list');
  assert.equal(list.buttonId, 'ANIMAL_goat');

  const statusOnly = { entry: [{ changes: [{ value: { statuses: [{ id: 'x', status: 'read' }] } }] }] };
  assert.equal(A.parseIncoming(statusOnly), null);
  assert.equal(A.parseIncoming({}), null);

  for (const m of [t, img, aud, btn, list]) assert.ok(MESSAGE_TYPES.includes(m.type));
});

test('matchProduct result shape (runs against fakes only; real A is checked by its own tests)', { skip: process.env.USE_FAKE_A !== 'true' }, async () => {
  const r = await A.matchProduct({ brand: 'Fakecillin', salt: 'Amoxicillin', expiry: '03/2027' });
  assert.equal(r.ok, true);
  assert.ok(r.productId === null || ID_PATTERNS.product.test(r.productId));
  assert.ok(['brand', 'salt'].includes(r.matchedBy));
  for (const s of r.saltIds) assert.match(s, ID_PATTERNS.salt);
  assert.ok(r.expiry === null || EXPIRY_PATTERN.test(r.expiry));
});

test('checkMedicine returns a contract verdict', async () => {
  const r = await B.checkMedicine(['SALT-9999'], 'cattle', '2030-01');
  assert.ok(Object.values(VERDICTS).includes(r.verdict));
  assert.ok(Array.isArray(r.reasons));
  assert.ok(r.waitingDays === null || typeof r.waitingDays === 'object');
  assert.equal(r.verdict, 'NOT_IN_LIST', 'an unknown salt must never get a verdict');
});
