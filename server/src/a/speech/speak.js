// speak(text, lang): reply text -> a WhatsApp voice note (OGG/Opus) in uploads/.
// The text is sent to the provider EXACTLY as given: never trimmed, translated
// or rewritten. Safety sentences are vet-reviewed and must be spoken word for word.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../../shared/config.js';
import { LANGS } from '../../shared/constants.js';
import { toOggOpus } from './ffmpeg.js';
import { TTS_URL, TTS_MODEL, TTS_SAMPLE_RATE, TTS_TEXT_MAX, LANG_CODE, VOICE, sarvamRequest, apiKey } from './sarvam.js';

// Tests replace the converter so they need no ffmpeg.
export const _deps = { toOggOpus };

export async function speak(text, lang) {
  if (!LANGS.includes(lang)) throw new RangeError(`speak: unknown language "${lang}" (use ${LANGS.join(' or ')})`);
  if (typeof text !== 'string' || text.trim() === '') throw new RangeError('speak needs non-empty text');
  if (text.length > TTS_TEXT_MAX) throw new RangeError(`speak: text is ${text.length} chars, provider max is ${TTS_TEXT_MAX}`);
  apiKey();

  const t0 = Date.now();
  const { data } = await sarvamRequest(
    {
      method: 'post',
      url: TTS_URL,
      headers: { 'content-type': 'application/json' },
      data: {
        text,
        language_code: LANG_CODE[lang],
        model: TTS_MODEL,
        speaker: VOICE[lang],
        speech_sample_rate: TTS_SAMPLE_RATE,
        output_audio_codec: 'wav',
      },
    },
    'speak',
  );
  const t1 = Date.now();

  const b64 = data?.audios?.[0];
  if (typeof b64 !== 'string' || b64 === '') throw new Error('[speech] speak failed: provider returned no audio');

  await fs.mkdir(config.paths.uploads, { recursive: true });
  const stem = `tts-${lang}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const wav = path.join(config.paths.uploads, `${stem}.wav`);
  const ogg = path.join(config.paths.uploads, `${stem}.ogg`);

  try {
    await fs.writeFile(wav, Buffer.from(b64, 'base64'));
    const out = await _deps.toOggOpus(wav, ogg);
    console.log(`[speech] speak ${lang}: tts ${t1 - t0} ms, convert ${Date.now() - t1} ms, ${text.length} chars`);
    return path.resolve(out);
  } finally {
    await fs.rm(wav, { force: true });
  }
}
