// Everything specific to the vision provider (Google Gemini) lives here, so it
// can be swapped by changing only this file.
//   POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
//   header x-goog-api-key; image sent inline as base64; reply text in
//   candidates[0].content.parts[].text
import axios from 'axios';
import { config } from '../../shared/config.js';

export const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
const TIMEOUT_MS = 30000;

export function visionSettings() {
  const missing = [];
  if (!config.vision.apiKey) missing.push('VISION_API_KEY');
  if (!config.vision.model) missing.push('VISION_MODEL');
  if (missing.length) throw new Error(`[vision] ${missing.join(' and ')} not set in server/.env`);
  return { apiKey: config.vision.apiKey, model: config.vision.model };
}

const isRetryable = (err) => !err.response || err.response.status === 429 || err.response.status >= 500;

function describe(err) {
  const status = err.response?.status;
  const msg = err.response?.data?.error?.message;
  return status ? `HTTP ${status}${msg ? `: ${msg}` : ''}` : err.message;
}

// Thrown when the provider cannot be reached or refuses the request after one retry.
export class VisionApiError extends Error {}

// Sends one prompt + one image. Returns the model's reply text ('' if it gave none).
// Retries once on a network error, 429 or 5xx; then throws VisionApiError.
export async function askVision({ prompt, imageBase64, mimeType }) {
  const { apiKey, model } = visionSettings();
  const request = () =>
    axios({
      method: 'post',
      url: `${BASE_URL}/models/${encodeURIComponent(model)}:generateContent`,
      timeout: TIMEOUT_MS,
      headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
      data: {
        contents: [{ role: 'user', parts: [{ text: prompt }, { inline_data: { mime_type: mimeType, data: imageBase64 } }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json' },
      },
    });

  let res;
  try {
    res = await request();
  } catch (err) {
    if (!isRetryable(err)) throw new VisionApiError(`[vision] request failed: ${describe(err)}`);
    try {
      res = await request();
    } catch (err2) {
      throw new VisionApiError(`[vision] request failed after retry: ${describe(err2)}`);
    }
  }

  const parts = res.data?.candidates?.[0]?.content?.parts ?? [];
  return parts.map((p) => p.text ?? '').join('');
}

// Sends one text-only prompt (no image). Same model, key, retry and errors as askVision.
// Used by interpretReply to map a farmer's free-text answer onto one of the offered options.
export async function askText({ prompt }) {
  const { apiKey, model } = visionSettings();
  const request = () =>
    axios({
      method: 'post',
      url: `${BASE_URL}/models/${encodeURIComponent(model)}:generateContent`,
      timeout: TIMEOUT_MS,
      headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
      data: {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json' },
      },
    });

  let res;
  try {
    res = await request();
  } catch (err) {
    if (!isRetryable(err)) throw new VisionApiError(`[vision] request failed: ${describe(err)}`);
    try {
      res = await request();
    } catch (err2) {
      throw new VisionApiError(`[vision] request failed after retry: ${describe(err2)}`);
    }
  }
  const parts = res.data?.candidates?.[0]?.content?.parts ?? [];
  return parts.map((p) => p.text ?? '').join('');
}

// One text -> one embedding vector (first-aid search, src/a/firstaid). Same key and retry as askText.
// The model and size must match data/firstaid.index.json (built by rag/build_index.py).
export async function embedText({ text, model, dims }) {
  const { apiKey } = visionSettings();
  const request = () =>
    axios({
      method: 'post',
      url: `${BASE_URL}/models/${encodeURIComponent(model)}:embedContent`,
      timeout: TIMEOUT_MS,
      headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
      data: { content: { parts: [{ text }] }, outputDimensionality: dims },
    });
  let res;
  try {
    res = await request();
  } catch (err) {
    if (!isRetryable(err)) throw new VisionApiError(`[embed] request failed: ${describe(err)}`);
    try {
      res = await request();
    } catch (err2) {
      throw new VisionApiError(`[embed] request failed after retry: ${describe(err2)}`);
    }
  }
  const values = res.data?.embedding?.values;
  if (!Array.isArray(values) || values.length !== dims) throw new VisionApiError('[embed] unexpected response');
  return values;
}
