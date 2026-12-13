// Everything specific to the speech provider (Sarvam AI) lives here, so it can
// be swapped by changing only this file. Docs checked 1 Dec 2026:
//   STT  POST https://api.sarvam.ai/speech-to-text  (multipart: file, model, mode, language_code)
//        -> { request_id, transcript, language_code }
//   TTS  POST https://api.sarvam.ai/text-to-speech  (JSON: text, language_code, model, speaker, ...)
//        -> { request_id, audios: [base64 WAV] }
//   Auth header: api-subscription-key
import axios from 'axios';
import { config } from '../../shared/config.js';

export const STT_URL = 'https://api.sarvam.ai/speech-to-text';
export const TTS_URL = 'https://api.sarvam.ai/text-to-speech';

export const STT_MODEL = 'saaras:v4';
// 'codemix': Hindi / Kannada words in their own script, English words in English letters
// ("मेरी cow को fever है"). Farmers mix English in, and our word lists read all three scripts.
// ('transcribe' wrote spoken English in Devanagari, "अराउंड 4 डेज", which nothing could match.)
export const STT_MODE = 'codemix';

export const TTS_MODEL = 'bulbul:v3';
export const TTS_SAMPLE_RATE = 48000; // matches the WhatsApp voice-note rate, so ffmpeg does not resample
export const TTS_TEXT_MAX = 2500; // provider limit, in characters

// Our language codes -> Sarvam's, and the voice for each.
export const LANG_CODE = Object.freeze({ hi: 'hi-IN', kn: 'kn-IN' });
export const VOICE = Object.freeze({ hi: 'shubh', kn: 'shubh' });

const TIMEOUT_MS = 30000;

export function apiKey() {
  if (!config.speech.apiKey) throw new Error('[speech] SPEECH_API_KEY is not set in server/.env');
  return config.speech.apiKey;
}

function isRetryable(err) {
  if (!err.response) return true; // network error, timeout
  const s = err.response.status;
  return s === 429 || s >= 500;
}

function describe(err) {
  const status = err.response?.status;
  const e = err.response?.data?.error;
  const detail = e?.message || e?.code || (typeof err.response?.data === 'string' ? err.response.data : '');
  return status ? `HTTP ${status}${detail ? `: ${detail}` : ''}` : err.message;
}

// Runs an axios request, retrying once on a network error, 429 or 5xx, then throws (PRD 5.4).
// reqConfig may be a function so a multipart body is rebuilt for the retry.
export async function sarvamRequest(reqConfig, label) {
  const attempt = () => {
    const c = typeof reqConfig === 'function' ? reqConfig() : reqConfig;
    return axios({ timeout: TIMEOUT_MS, ...c, headers: { 'api-subscription-key': apiKey(), ...c.headers } });
  };
  try {
    return await attempt();
  } catch (err) {
    if (!isRetryable(err)) throw new Error(`[speech] ${label} failed: ${describe(err)}`);
    try {
      return await attempt();
    } catch (err2) {
      throw new Error(`[speech] ${label} failed after retry: ${describe(err2)}`);
    }
  }
}
