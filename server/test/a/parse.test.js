import test from 'node:test';
import assert from 'node:assert/strict';
import { parseIncoming } from '../../src/a/whatsapp/parse.js';
import { parseIncoming as fakeParse } from '../../src/b/fakes/personA.fake.js';

const wrap = (message) => ({ entry: [{ changes: [{ value: { messages: [message] } }] }] });
const base = { from: '919876543210', id: 'wamid.1', timestamp: '1764000000' };

const samples = {
  text: { ...base, type: 'text', text: { body: 'hello' } },
  image: { ...base, type: 'image', image: { id: 'MEDIA1', mime_type: 'image/jpeg' } },
  imageWithCaption: { ...base, type: 'image', image: { id: 'MEDIA1', caption: 'cow medicine' } },
  voiceNote: { ...base, type: 'audio', audio: { id: 'MEDIA2', voice: true, mime_type: 'audio/ogg; codecs=opus' } },
  buttonReply: { ...base, type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'CHECKIN_SAME', title: 'Same' } } },
  listReply: { ...base, type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'ANIMAL_goat', title: 'Goat' } } },
  templateButton: { ...base, type: 'button', button: { payload: 'DAY7_YES', text: 'Yes' } },
  sticker: { ...base, type: 'sticker', sticker: { id: 'S1' } },
  location: { ...base, type: 'location', location: { latitude: 12.7, longitude: 77.2 } },
  unknownInteractive: { ...base, type: 'interactive', interactive: { type: 'nfm_reply' } },
};

test('every sample deep-equals B\'s reference version', () => {
  for (const [name, m] of Object.entries(samples)) {
    assert.deepEqual(parseIncoming(wrap(m)), fakeParse(wrap(m)), `mismatch for ${name}`);
  }
});

test('text', () => {
  assert.deepEqual(parseIncoming(wrap(samples.text)), {
    from: '919876543210', id: 'wamid.1', timestamp: 1764000000, type: 'text', text: 'hello',
  });
});

test('image keeps mediaId and caption', () => {
  const r = parseIncoming(wrap(samples.imageWithCaption));
  assert.equal(r.type, 'image');
  assert.equal(r.mediaId, 'MEDIA1');
  assert.equal(r.text, 'cow medicine');
});

test('voice note is audio', () => {
  const r = parseIncoming(wrap(samples.voiceNote));
  assert.equal(r.type, 'audio');
  assert.equal(r.mediaId, 'MEDIA2');
});

test('button, list and template button all carry buttonId', () => {
  assert.deepEqual(
    [samples.buttonReply, samples.listReply, samples.templateButton].map((m) => {
      const r = parseIncoming(wrap(m));
      return [r.type, r.buttonId, r.text];
    }),
    [['button', 'CHECKIN_SAME', 'Same'], ['list', 'ANIMAL_goat', 'Goat'], ['button', 'DAY7_YES', 'Yes']],
  );
});

test('stickers, locations and unknown interactive types are unsupported', () => {
  for (const m of [samples.sticker, samples.location, samples.unknownInteractive]) {
    assert.equal(parseIncoming(wrap(m)).type, 'unsupported');
  }
});

test('a shared location stays unsupported but carries { lat, lng } (contract addition); bad numbers are dropped', () => {
  assert.deepEqual(parseIncoming(wrap(samples.location)).location, { lat: 12.7, lng: 77.2 });
  const bad = { ...samples.location, location: { latitude: 'abc', longitude: 999 } };
  assert.equal(parseIncoming(wrap(bad)).type, 'unsupported');
  assert.equal('location' in parseIncoming(wrap(bad)), false);
});

test('timestamp is a Number, from and id are strings', () => {
  const r = parseIncoming(wrap({ ...samples.text, from: 919876543210 }));
  assert.equal(typeof r.timestamp, 'number');
  assert.equal(typeof r.from, 'string');
  assert.equal(typeof r.id, 'string');
});

test('status updates and empty bodies give null', () => {
  const statusOnly = { entry: [{ changes: [{ value: { statuses: [{ id: 'x', status: 'read' }] } }] }] };
  assert.equal(parseIncoming(statusOnly), null);
  assert.equal(parseIncoming({}), null);
  assert.equal(parseIncoming(undefined), null);
  assert.equal(parseIncoming({ entry: [] }), null);
});
