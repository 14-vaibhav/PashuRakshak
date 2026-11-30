// Downloading photos / voice notes the farmer sent, and uploading our voice replies.
import fs from 'node:fs/promises';
import path from 'node:path';
import FormData from 'form-data';
import { config } from '../../shared/config.js';
import { graphBase, graphRequest } from './graph.js';

const EXT_BY_MIME = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'audio/ogg': 'ogg',
  'audio/opus': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/amr': 'amr',
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/aac': 'm4a',
};

// "audio/ogg; codecs=opus" -> "ogg"
export function extForMime(mime) {
  const clean = String(mime || '').split(';')[0].trim().toLowerCase();
  return EXT_BY_MIME[clean] || 'bin';
}

// Media IDs are digits from Meta, but never trust them inside a file path.
const safeName = (id) => String(id).replace(/[^A-Za-z0-9_-]/g, '_');

export async function downloadMedia(mediaId) {
  if (!mediaId) throw new RangeError('downloadMedia needs a mediaId');

  // 1) Ask Meta where the file is.
  const { data: meta } = await graphRequest(
    { method: 'get', url: `${graphBase()}/${encodeURIComponent(mediaId)}` },
    'downloadMedia (lookup)',
  );

  // 2) Fetch the bytes. The URL needs the same Bearer token.
  const { data: bytes } = await graphRequest(
    { method: 'get', url: meta.url, responseType: 'arraybuffer' },
    'downloadMedia (file)',
  );

  await fs.mkdir(config.paths.uploads, { recursive: true });
  const filePath = path.join(config.paths.uploads, `${safeName(mediaId)}.${extForMime(meta.mime_type)}`);
  await fs.writeFile(filePath, Buffer.from(bytes));
  return path.resolve(filePath);
}

// Uploads a local file to WhatsApp and returns its media ID (used by sendAudio).
export async function uploadMedia(filePath, mimeType = 'audio/ogg') {
  const bytes = await fs.readFile(filePath); // clear error if speak() gave a bad path

  // A fresh form for each attempt: a form body can only be sent once.
  const { data } = await graphRequest(() => {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mimeType);
    form.append('file', bytes, { filename: path.basename(filePath), contentType: mimeType });
    return {
      method: 'post',
      url: `${graphBase()}/${config.wa.phoneNumberId}/media`,
      data: form,
      headers: form.getHeaders(),
      maxBodyLength: Infinity,
    };
  }, 'uploadMedia');
  return data.id;
}
