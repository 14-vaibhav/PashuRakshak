// readLabel(photoPath): photo of a medicine -> LabelResult (PRD sections 5.3 and 16).
//
// Safety: the model only READS. It never guesses: unclear fields are null, and
// our code refuses (ok:false) when the reading is not trustworthy.
//   not a medicine package          -> NOT_MEDICINE
//   invalid JSON twice              -> UNREADABLE
//   brand and salt both unreadable  -> UNREADABLE
//   confidence < 0.75               -> LOW_CONFIDENCE
//   provider down after one retry   -> API_ERROR (returned, never thrown)
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { ANIMALS, LIMITS } from '../../shared/constants.js';
import { askVision, VisionApiError, visionSettings } from './gemini.js';

const TEXT_FIELDS = ['brand', 'salt', 'strength', 'form', 'expiry'];

export const PROMPT = `You read the printed label of a veterinary or human medicine package (strip, bottle, vial, box or sachet) from a photo.
Return ONLY one JSON object, no prose, no markdown, with exactly these keys:
{
  "isMedicine": boolean,         // false if the photo is not a medicine package or label
  "brand": string|null,          // brand / trade name exactly as printed
  "salt": string|null,           // active ingredient(s) exactly as printed; several joined with " + "
  "strength": string|null,       // e.g. "500 mg", "200 mg/ml", "10% w/v", exactly as printed
  "form": string|null,           // e.g. "bolus", "injection", "tablet", as printed
  "expiry": string|null,         // the expiry text exactly as printed, e.g. "EXP 03/27" (NOT the manufacturing date)
  "forVeterinaryUse": boolean|null, // true if it says "for veterinary use" or similar, false if it says human use, else null
  "targetAnimals": string[],     // only from: ${ANIMALS.join(', ')}. Only animals printed on the label. Use [] if none.
  "milkWithdrawal": string|null, // the MILK withdrawal / waiting period text exactly as printed (e.g. "Milk: 72 hours"), else null
  "unreadableFields": string[],  // names of the fields above you set to null because you could not read them with certainty
  "confidence": number           // 0 to 1: your honest probability that BOTH brand and salt are exactly correct
}
Rules:
- Copy text exactly as printed. Do not correct spelling, translate, expand abbreviations or fill in from memory.
- If any part of a field is blurred, cut off, covered or uncertain, set that field to null and list it in unreadableFields. Never guess.
- Do not infer the salt from the brand name, or the brand from the salt.
- milkWithdrawal: copy only the part about milk, exactly as printed. Never fill it in from what you know about the medicine; if no milk withdrawal period is printed or readable, use null.
- If the photo is not a medicine package, set isMedicine to false, every text field to null and confidence to 0.`;

const nullableText = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : typeof v === 'string' ? v.trim() : v),
  z.string().nullable(),
);

export const LabelSchema = z.object({
  isMedicine: z.boolean(),
  brand: nullableText,
  salt: nullableText,
  strength: nullableText,
  form: nullableText,
  expiry: nullableText,
  forVeterinaryUse: z.boolean().nullable(),
  targetAnimals: z.array(z.string()),
  milkWithdrawal: nullableText.optional().transform((v) => v ?? null),
  unreadableFields: z.array(z.string()),
  confidence: z.number().min(0).max(1),
});

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.heic': 'image/heic' };

// The model's text -> validated object, or null if it is not valid JSON in our shape.
export function parseReply(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const clean = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let json;
  try {
    json = JSON.parse(clean);
  } catch {
    return null;
  }
  const r = LabelSchema.safeParse(json);
  return r.success ? r.data : null;
}

/**
 * The printed milk waiting period -> whole days, or null when there is no single clear number.
 * Never guessed: "72 hours" -> 3, "3 days" -> 3, "36 hrs" -> 2 (hours are rounded UP), "Nil" -> 0.
 * Two different numbers ("3-5 days", "milk 3 days, meat 28 days") -> null.
 */
export function milkDaysFromText(text) {
  const s = String(text ?? '').toLowerCase();
  if (!s.trim()) return null;
  if (/\b(?:nil|zero|none)\b/.test(s) && !/\d/.test(s)) return 0;
  const found = [...s.matchAll(/(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|days?|d)\b/g)].map((m) => {
    const n = Number(m[1]);
    return m[2].startsWith('h') ? Math.ceil(n / 24) : Math.ceil(n);
  });
  const numbers = s.match(/\d+(?:\.\d+)?/g) ?? [];
  if (found.length !== 1 || numbers.length !== 1) return null;
  return found[0];
}

// Validated model output -> LabelResult.
export function toLabelResult(raw) {
  if (!raw.isMedicine) return { ok: false, reason: 'NOT_MEDICINE' };
  if (!raw.brand && !raw.salt) return { ok: false, reason: 'UNREADABLE' };
  if (raw.confidence < LIMITS.labelConfidenceMin) return { ok: false, reason: 'LOW_CONFIDENCE' };

  const targetAnimals = [...new Set(raw.targetAnimals.map((a) => a.trim().toLowerCase()).filter((a) => ANIMALS.includes(a)))];
  const unreadable = new Set(raw.unreadableFields.filter((f) => TEXT_FIELDS.includes(f) || f === 'forVeterinaryUse'));
  for (const f of TEXT_FIELDS) if (raw[f] === null) unreadable.add(f);

  return {
    ok: true,
    label: {
      brand: raw.brand,
      salt: raw.salt,
      strength: raw.strength,
      form: raw.form,
      expiry: raw.expiry,
      forVeterinaryUse: raw.forVeterinaryUse,
      targetAnimals,
      milkWithdrawal: raw.milkWithdrawal ?? null, // exactly as printed
      milkWithdrawalDays: milkDaysFromText(raw.milkWithdrawal),
      unreadableFields: [...unreadable],
      confidence: raw.confidence,
    },
  };
}

export async function readLabel(photoPath) {
  if (!photoPath) throw new RangeError('readLabel needs a photo path');
  visionSettings(); // a missing key or model is a setup mistake: fail loudly
  const bytes = await fs.readFile(photoPath); // a missing file is a programming mistake: throws
  const mimeType = MIME[path.extname(photoPath).toLowerCase()] || 'image/jpeg';
  const imageBase64 = bytes.toString('base64');

  const t0 = Date.now();
  const done = (result, note = '') => {
    console.log(`[vision] readLabel ${path.basename(photoPath)}: ${Date.now() - t0} ms, ${result.ok ? 'ok' : result.reason}${note}`);
    return result;
  };

  // Up to two model answers: one retry if the first is not valid JSON in our shape.
  for (let attempt = 1; attempt <= 2; attempt++) {
    let text;
    try {
      text = await askVision({ prompt: PROMPT, imageBase64, mimeType });
    } catch (err) {
      if (err instanceof VisionApiError) return done({ ok: false, reason: 'API_ERROR' }, ` (${err.message})`);
      throw err;
    }
    const raw = parseReply(text);
    if (raw) return done(toLabelResult(raw), ` (confidence ${raw.confidence})`);
    console.warn(`[vision] readLabel ${path.basename(photoPath)}: invalid JSON on attempt ${attempt}`);
  }
  return done({ ok: false, reason: 'UNREADABLE' }, ' (invalid JSON twice)');
}
