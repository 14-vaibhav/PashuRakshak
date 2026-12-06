import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { convert, toWav16kMono, toOggOpus } from '../../src/a/speech/ffmpeg.js';

const run = promisify(execFile);
const has = (bin) => !spawnSync(bin, ['-version'], { stdio: 'ignore' }).error;
// CI may not have ffmpeg; the real-conversion tests skip there instead of failing.
const noFfmpeg = !has('ffmpeg') || !has('ffprobe') ? 'ffmpeg/ffprobe not installed' : false;

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pr-ffmpeg-'));
test.after(() => fs.rm(dir, { recursive: true, force: true }));
const at = (name) => path.join(dir, name);

async function probe(file) {
  const { stdout } = await run('ffprobe', [
    '-v', 'error', '-show_entries', 'stream=codec_name,sample_rate,channels', '-of', 'json', file,
  ]);
  return JSON.parse(stdout).streams[0];
}

// A 1-second stereo tone, saved as a WhatsApp-style OGG/Opus voice note.
async function makeVoiceNote(file) {
  await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
    '-ac', '2', '-c:a', 'libopus', '-ar', '48000', file,
  ]);
}

test('OGG voice note -> 16 kHz mono WAV', { skip: noFfmpeg }, async () => {
  await makeVoiceNote(at('in.ogg'));
  const out = await toWav16kMono(at('in.ogg'), at('out.wav'));
  assert.equal(out, path.resolve(at('out.wav')));
  const s = await probe(out);
  assert.equal(s.codec_name, 'pcm_s16le');
  assert.equal(s.sample_rate, '16000');
  assert.equal(s.channels, 1);
});

test('WAV -> OGG/Opus 48 kHz mono for WhatsApp', { skip: noFfmpeg }, async () => {
  await makeVoiceNote(at('src.ogg'));
  await toWav16kMono(at('src.ogg'), at('tts.wav'));
  const out = await toOggOpus(at('tts.wav'), at('reply.ogg'));
  const s = await probe(out);
  assert.equal(s.codec_name, 'opus');
  assert.equal(s.sample_rate, '48000');
  assert.equal(s.channels, 1);
});

test('existing output is overwritten', { skip: noFfmpeg }, async () => {
  await makeVoiceNote(at('again.ogg'));
  await fs.writeFile(at('again.wav'), 'old');
  await toWav16kMono(at('again.ogg'), at('again.wav'));
  assert.notEqual(await fs.readFile(at('again.wav'), 'utf8'), 'old');
});

test('a bad input rejects with ffmpeg\'s error output', { skip: noFfmpeg }, async () => {
  await fs.writeFile(at('broken.ogg'), 'this is not audio');
  await assert.rejects(toWav16kMono(at('broken.ogg'), at('broken.wav')), /ffmpeg exited with code \d+: .+/);
});

test('a missing input file rejects', { skip: noFfmpeg }, async () => {
  await assert.rejects(convert(at('nope.ogg'), at('nope.wav')), /ffmpeg exited with code/);
});

test('missing ffmpeg binary gives a clear error', async () => {
  await assert.rejects(
    convert(at('a.ogg'), at('a.wav'), [], { bin: 'ffmpeg-does-not-exist-xyz' }),
    /ffmpeg not found on PATH.*brew install ffmpeg/,
  );
});

// Uses a shell script as a fake ffmpeg, which Windows cannot run.
test('a stuck ffmpeg is killed after the timeout', { skip: process.platform === 'win32' ? 'needs a POSIX shell' : false }, async () => {
  // A fake "ffmpeg" that never finishes on its own.
  const fake = at('stuck-ffmpeg.sh');
  await fs.writeFile(fake, '#!/bin/sh\nsleep 10\n', { mode: 0o755 });
  const started = Date.now();
  await assert.rejects(convert(at('a.ogg'), at('a.wav'), [], { bin: fake, timeoutMs: 200 }), /ffmpeg timed out after 200 ms/);
  assert.ok(Date.now() - started < 5000);
});

test('programming mistakes are rejected before spawning', async () => {
  await assert.rejects(convert('', 'x.wav'), RangeError);
  await assert.rejects(convert('a.ogg', 'b.wav', '-ar 16000'), RangeError);
});
