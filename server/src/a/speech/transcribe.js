// transcribe(audioPath, lang): a farmer's voice note -> text in their language.
// Returns '' if nothing was heard. Provider failures retry once, then throw.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import FormData from 'form-data';
import { config } from '../../shared/config.js';
import { LANGS } from '../../shared/constants.js';
import { toWav16kMono } from './ffmpeg.js';
import { STT_URL, STT_MODEL, STT_MODE, LANG_CODE, sarvamRequest, apiKey } from './sarvam.js';

// Tests replace the converter so they need no ffmpeg.
export const _deps = { toWav16kMono };

export async function transcribe(audioPath, lang) {
  if (!LANGS.includes(lang)) throw new RangeError(`transcribe: unknown language "${lang}" (use ${LANGS.join(' or ')})`);
  if (!audioPath) throw new RangeError('transcribe needs an audio file path');
  apiKey(); // fail early and clearly if the key is missing

  const t0 = Date.now();
  await fs.mkdir(config.paths.uploads, { recursive: true });
  const stem = path.basename(audioPath, path.extname(audioPath));
  const wav = path.join(config.paths.uploads, `${stem}-${crypto.randomBytes(4).toString('hex')}-16k.wav`);

  try {
    await _deps.toWav16kMono(audioPath, wav);
    const t1 = Date.now();
    const bytes = await fs.readFile(wav);

    const { data } = await sarvamRequest(() => {
      const form = new FormData();
      form.append('file', bytes, { filename: path.basename(wav), contentType: 'audio/wav' });
      form.append('model', STT_MODEL);
      form.append('mode', STT_MODE);
      form.append('language_code', LANG_CODE[lang]);
      return { method: 'post', url: STT_URL, data: form, headers: form.getHeaders(), maxBodyLength: Infinity };
    }, 'transcribe');

    const t2 = Date.now();
    const text = typeof data?.transcript === 'string' ? data.transcript.trim() : '';
    console.log(`[speech] transcribe ${lang}: convert ${t1 - t0} ms, stt ${t2 - t1} ms, ${text.length} chars`);
    return text;
  } finally {
    await fs.rm(wav, { force: true });
  }
}
