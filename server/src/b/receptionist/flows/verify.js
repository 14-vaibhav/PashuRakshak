// Owned by B. Checking a clean-milk proof code from any phone: "VERIFY PR-7K3M-Q9TX".
// Works for a dairy that has never used PashuRakshak: no sign-up, no farmer record is created.
// Replies show only what the dairy needs (animal type, village, medicine, dates), never the farmer's phone.
import { Treatment, Case, Animal, Farmer } from '../../db/models.js';
import { normalizeProofCode } from '../../db/helpers.js';
import { getSentence } from '../../safety/sentences.js';
import { sendRaw } from '../messages.js';
import { milkStatus, waitEndsAt } from '../../safety/milkRelease.js';

export const parseVerify = (text) => {
  const m = /^\s*verify\b\s*(.*)$/i.exec(String(text ?? ''));
  return m ? m[1] : null;
};

const day = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** Looks a code up. Returns { status: 'CLEAN' | 'WAITING' | 'NOT_FOUND', ... } (also used by the web Verify page). */
export async function lookupProof(input) {
  const code = normalizeProofCode(input);
  const t = code ? await Treatment.findOne({ proofCode: code }).lean() : null;
  if (!t) return { status: 'NOT_FOUND', code: code ?? String(input ?? '').trim().toUpperCase() };
  const c = await Case.findById(t.case).lean();
  const animal = c ? await Animal.findById(c.animal).lean() : null;
  // CLEAN only while the release rule still holds (e.g. not if a new medicine was started since).
  const { status, blockers } = await milkStatus(t);
  return {
    status: status === 'CLEAN' ? 'CLEAN' : 'WAITING',
    code,
    animal: animal ? { type: animal.type, tag: animal.tag ?? null } : null,
    village: c?.village ?? null,
    medicine: t.label?.brand ?? t.productId ?? null,
    waitingDays: t.waitingDays?.milk ?? null,
    withdrawalEndsAt: waitEndsAt(t) ?? t.withdrawalEndsAt ?? null,
    cleanMilkIssuedAt: t.cleanMilkIssuedAt ?? null,
    blockers, // why it is not CLEAN (the Verify page explains it)
    isSample: Boolean(c?.isSample),
    treatmentId: t._id,
  };
}

/** Replies to "VERIFY <code>" on WhatsApp or SMS. */
export async function replyVerify(phone, input) {
  const known = await Farmer.findOne({ phone: String(phone) }, 'language').lean();
  const lang = known?.language || 'hi';
  const p = await lookupProof(input);
  const text = p.status === 'NOT_FOUND'
    ? getSentence('VERIFY_NOT_FOUND', lang, { code: p.code || '-' })
    : getSentence(p.status === 'CLEAN' ? 'VERIFY_CLEAN' : 'VERIFY_WAITING', lang, {
      code: p.code,
      animal: [p.animal?.type, p.animal?.tag].filter(Boolean).join(' ') || '-',
      village: p.village ?? '-',
      medicine: p.medicine ?? '-',
      date: p.withdrawalEndsAt ? day(p.withdrawalEndsAt) : '-',
    });
  return sendRaw(phone, text);
}
