import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import axios from 'axios';

process.env.SPEECH_API_KEY = 'test-speech-key';
process.env.UPLOAD_DIR = path.join(os.tmpdir(), `pr-speech-${process.pid}`);
const UPLOADS = process.env.UPLOAD_DIR;

const { transcribe, _deps: tDeps } = await import('../../src/a/speech/transcribe.js');
const { speak, _deps: sDeps } = await import('../../src/a/speech/speak.js');
const A = await import('../../src/a/index.js');

const run = promisify(execFile);

// ---- fakes: no network, no ffmpeg ----
let calls = [];
let reply = () => ({ status: 200, data: {} });
axios.defaults.adapter = async (cfg) => {
  calls.push(cfg);
  const r = await reply(cfg, calls.length);
  if (r.networkError || r.status >= 400) {
    const err = new Error(r.networkError ? 'socket hang up' : `Request failed with status ${r.status}`);
    if (!r.networkError) err.response = { status: r.status, data: r.data ?? {} };
    throw err;
  }
  return { data: r.data, status: r.status, statusText: 'OK', headers: {}, config: cfg };
};
const reset = (fn) => {
  calls = [];
  reply = fn;
};
// Copy instead of converting, and remember what was asked.
const conversions = [];
const fakeConvert = async (input, output) => {
  conversions.push([input, output]);
  await fs.copyFile(input, output);
  return path.resolve(output);
};
tDeps.toWav16kMono = fakeConvert;
sDeps.toOggOpus = fakeConvert;

// Reads the fields out of a multipart body (form-data object or buffer).
const bodyText = (cfg) => (typeof cfg.data?.getBuffer === 'function' ? cfg.data.getBuffer() : Buffer.from(cfg.data)).toString('latin1');
const field = (cfg, name) => bodyText(cfg).match(new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`))?.[1];

await fs.mkdir(UPLOADS, { recursive: true });
const voiceNote = path.join(UPLOADS, 'VOICE1.ogg');
await fs.writeFile(voiceNote, 'fake-ogg-bytes');
test.after(() => fs.rm(UPLOADS, { recursive: true, force: true }));

// ---- transcribe ----

test('transcribe: sends 16 kHz WAV to Sarvam with the right fields and returns the text', async () => {
  reset(() => ({ status: 200, data: { request_id: 'r1', transcript: '  गाय खाना नहीं खा रही  ', language_code: 'hi-IN' } }));
  const text = await transcribe(voiceNote, 'hi');
  assert.equal(text, 'गाय खाना नहीं खा रही');
  assert.equal(calls.length, 1);
  const c = calls[0];
  assert.equal(c.url, 'https://api.sarvam.ai/speech-to-text');
  assert.equal(c.method, 'post');
  assert.equal(c.headers['api-subscription-key'], 'test-speech-key');
  assert.equal(field(c, 'model'), 'saaras:v4');
  assert.equal(field(c, 'mode'), 'transcribe');
  assert.equal(field(c, 'language_code'), 'hi-IN');
  assert.match(bodyText(c), /name="file"; filename="VOICE1-[0-9a-f]+-16k\.wav"/);
});

test('transcribe: Kannada uses kn-IN', async () => {
  reset(() => ({ status: 200, data: { transcript: 'ಹಸು ತಿನ್ನುತ್ತಿಲ್ಲ' } }));
  assert.equal(await transcribe(voiceNote, 'kn'), 'ಹಸು ತಿನ್ನುತ್ತಿಲ್ಲ');
  assert.equal(field(calls[0], 'language_code'), 'kn-IN');
});

test('transcribe: nothing heard returns an empty string', async () => {
  reset(() => ({ status: 200, data: { transcript: '' } }));
  assert.equal(await transcribe(voiceNote, 'hi'), '');
  reset(() => ({ status: 200, data: { transcript: '   ' } }));
  assert.equal(await transcribe(voiceNote, 'hi'), '');
  reset(() => ({ status: 200, data: {} }));
  assert.equal(await transcribe(voiceNote, 'hi'), '');
});

test('transcribe: the temporary WAV is deleted, the original voice note is kept', async () => {
  reset(() => ({ status: 200, data: { transcript: 'ok' } }));
  await transcribe(voiceNote, 'hi');
  const files = await fs.readdir(UPLOADS);
  assert.ok(files.includes('VOICE1.ogg'));
  assert.ok(!files.some((f) => f.endsWith('-16k.wav')), files.join(','));
});

test('transcribe: retries once on 503, then succeeds', async () => {
  reset((cfg, n) => (n === 1 ? { status: 503 } : { status: 200, data: { transcript: 'दूसरी बार' } }));
  assert.equal(await transcribe(voiceNote, 'hi'), 'दूसरी बार');
  assert.equal(calls.length, 2);
});

test('transcribe: retries once on a network error, then throws', async () => {
  reset(() => ({ networkError: true }));
  await assert.rejects(transcribe(voiceNote, 'hi'), /\[speech\] transcribe failed after retry: socket hang up/);
  assert.equal(calls.length, 2);
});

test('transcribe: 429 rate limit is retried', async () => {
  reset((cfg, n) => (n === 1 ? { status: 429, data: { error: { code: 'rate_limit_exceeded_error' } } } : { status: 200, data: { transcript: 'ok' } }));
  assert.equal(await transcribe(voiceNote, 'hi'), 'ok');
});

test('transcribe: a bad key (403) is not retried and the message is shown', async () => {
  reset(() => ({ status: 403, data: { error: { message: 'Invalid API key', code: 'invalid_api_key_error' } } }));
  await assert.rejects(transcribe(voiceNote, 'hi'), /transcribe failed: HTTP 403: Invalid API key/);
  assert.equal(calls.length, 1);
});

test('transcribe: unknown language or no path is a programming mistake', async () => {
  await assert.rejects(transcribe(voiceNote, 'ta'), RangeError);
  await assert.rejects(transcribe('', 'hi'), RangeError);
});

// ---- speak ----

const fakeWav = Buffer.from('RIFF....WAVEfake').toString('base64');

test('speak: sends the text unchanged and returns an OGG path in uploads/', async () => {
  reset(() => ({ status: 200, data: { request_id: 'r2', audios: [fakeWav] } }));
  const text = '  यह दवा गाय के लिए है। 5 दिन तक दूध न बेचें।  ';
  const out = await speak(text, 'hi');
  const sent = JSON.parse(calls[0].data);
  assert.equal(sent.text, text, 'text must reach the provider exactly as given');
  assert.deepEqual(
    { url: calls[0].url, lang: sent.language_code, model: sent.model, speaker: sent.speaker, rate: sent.speech_sample_rate, codec: sent.output_audio_codec },
    { url: 'https://api.sarvam.ai/text-to-speech', lang: 'hi-IN', model: 'bulbul:v3', speaker: 'shubh', rate: 48000, codec: 'wav' },
  );
  assert.equal(calls[0].headers['api-subscription-key'], 'test-speech-key');
  assert.ok(path.isAbsolute(out));
  assert.equal(path.dirname(out), path.resolve(UPLOADS));
  assert.match(path.basename(out), /^tts-hi-\d+-[0-9a-f]+\.ogg$/);
  assert.equal(await fs.readFile(out, 'utf8'), 'RIFF....WAVEfake');
  assert.ok(!(await fs.readdir(UPLOADS)).some((f) => f.startsWith('tts-') && f.endsWith('.wav')), 'temporary WAV removed');
});

test('speak: Kannada uses kn-IN', async () => {
  reset(() => ({ status: 200, data: { audios: [fakeWav] } }));
  await speak('ಈ ಔಷಧಿ ಹಸುವಿಗೆ.', 'kn');
  assert.equal(JSON.parse(calls[0].data).language_code, 'kn-IN');
});

test('speak: two calls never overwrite each other', async () => {
  reset(() => ({ status: 200, data: { audios: [fakeWav] } }));
  const [a, b] = await Promise.all([speak('एक', 'hi'), speak('दो', 'hi')]);
  assert.notEqual(a, b);
});

test('speak: retries once on 500, then throws', async () => {
  reset(() => ({ status: 500 }));
  await assert.rejects(speak('नमस्ते', 'hi'), /\[speech\] speak failed after retry: HTTP 500/);
  assert.equal(calls.length, 2);
});

test('speak: no audio in the response throws', async () => {
  reset(() => ({ status: 200, data: { audios: [] } }));
  await assert.rejects(speak('नमस्ते', 'hi'), /provider returned no audio/);
});

test('speak: programming mistakes throw RangeError before any request', async () => {
  reset(() => ({ status: 200, data: { audios: [fakeWav] } }));
  await assert.rejects(speak('', 'hi'), RangeError);
  await assert.rejects(speak('नमस्ते', 'en'), RangeError);
  await assert.rejects(speak('क'.repeat(2501), 'hi'), /provider max is 2500/);
  assert.equal(calls.length, 0);
});

// ---- wiring and config ----

test('index.js exports the real transcribe and speak', () => {
  assert.equal(A.transcribe, transcribe);
  assert.equal(A.speak, speak);
});

test('a missing SPEECH_API_KEY gives a clear error', async () => {
  const mod = fileURLToPath(new URL('../../src/a/speech/speak.js', import.meta.url));
  const code = `const { speak } = await import(${JSON.stringify(mod)});
    try { await speak('नमस्ते', 'hi'); } catch (e) { console.log(e.message); }`;
  const { stdout } = await run(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...process.env, SPEECH_API_KEY: '' },
  });
  assert.match(stdout, /SPEECH_API_KEY is not set/);
});

// ---- with real ffmpeg: the voice note really is OGG/Opus ----

const hasFfmpeg = !spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).error && !spawnSync('ffprobe', ['-version'], { stdio: 'ignore' }).error;

test('speak with real ffmpeg produces a 48 kHz mono Opus voice note', { skip: hasFfmpeg ? false : 'ffmpeg not installed' }, async () => {
  const { toOggOpus } = await import('../../src/a/speech/ffmpeg.js');
  const toneWav = path.join(UPLOADS, 'tone.wav');
  await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=1', '-ar', '48000', toneWav]);
  const b64 = (await fs.readFile(toneWav)).toString('base64');

  sDeps.toOggOpus = toOggOpus;
  try {
    reset(() => ({ status: 200, data: { audios: [b64] } }));
    const out = await speak('नमस्ते', 'hi');
    const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,sample_rate,channels', '-of', 'json', out]);
    const s = JSON.parse(stdout).streams[0];
    assert.deepEqual([s.codec_name, s.sample_rate, s.channels], ['opus', '48000', 1]);
  } finally {
    sDeps.toOggOpus = fakeConvert;
  }
});
