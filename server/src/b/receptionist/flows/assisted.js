// Owned by B. Assisted mode: a para-vet / Pashu Sakhi with a smartphone reports for a farmer who has a basic
// phone (or no phone). Commands, typed by the para-vet on WhatsApp:
//   FARMER 98765 43210        register / pick the farmer (follow-ups by SMS)
//   FARMER 98765 43210 CALL   same, follow-ups by voice call (keypad answers)
//   FOR 3210 2                answer a follow-up on the farmer's behalf (last 4 digits + the reply)
//   DONE                      stop reporting for that farmer
// After FARMER, the para-vet sends the medicine photo as usual; the case goes into the FARMER's passbook.
import { Farmer } from '../../db/models.js';
import { normalizePhone } from '../../db/helpers.js';
import { say, askProxyConsent } from '../messages.js';
import { setState, ctxOf } from '../state.js';

export const isParavet = (f) => f.role === 'paravet' || f.role === 'vet';

/** Returns { cmd, ... } for an assisted-mode command, or null when the text is not one. */
export function parseAssistedCommand(text) {
  const s = String(text ?? '').trim();
  let m = /^farmer\s+([+\d][\d\s-]{8,16})\s*(call|ivr|sms)?\s*$/i.exec(s);
  if (m) return { cmd: 'FARMER', phone: m[1].trim(), mode: (m[2] ?? 'sms').toLowerCase() };
  m = /^for\s+(\d{4,12})\s+(.+)$/i.exec(s);
  if (m) return { cmd: 'FOR', digits: m[1], reply: m[2].trim() };
  if (/^done$/i.test(s)) return { cmd: 'DONE' };
  return null;
}

/** FARMER <phone> [CALL]: find or create the farmer, link them to this para-vet, then ask for consent. */
export async function onRegisterFarmer(paravet, phoneText, mode) {
  const phone = normalizePhone(phoneText);
  if (!phone || phone === paravet.phone) return say(paravet, 'PROXY_BAD_PHONE');
  const existing = await Farmer.findOne({ phone });
  // Someone already using WhatsApp themselves keeps their channel; only basic-phone farmers are switched.
  const channel = existing?.lastInboundAt ? existing.channel : mode === 'call' || mode === 'ivr' ? 'ivr' : 'sms';
  const farmer = await Farmer.findOneAndUpdate(
    { phone },
    {
      $set: { channel, linkedParavet: paravet._id, onboardedBy: paravet._id },
      $setOnInsert: { phone, village: paravet.village, language: paravet.language, role: 'farmer' },
    },
    { upsert: true, returnDocument: 'after' },
  );
  await setState(paravet, 'IDLE', { actingFor: String(farmer._id) });
  return askProxyConsent(paravet, farmer.phone);
}

/** PROXY_CONSENT_YES / NO: the farmer's answer, recorded on the farmer. Then ready for the photo. */
export async function onProxyConsent(paravet, buttonId) {
  const ctx = ctxOf(paravet);
  const farmer = ctx.actingFor ? await Farmer.findById(ctx.actingFor) : null;
  if (!farmer) return say(paravet, 'PROXY_HELP');
  const yes = buttonId === 'PROXY_CONSENT_YES';
  await Farmer.updateOne({ _id: farmer._id }, { $set: { consentToShare: yes, consentAt: new Date() } });
  return say(paravet, 'PROXY_READY', { phone: farmer.phone.slice(-4) });
}

/** DONE: stop reporting for the farmer. */
export async function onDone(paravet) {
  await setState(paravet, 'IDLE', { actingFor: undefined });
  return say(paravet, 'PROXY_DONE');
}

/**
 * FOR <last digits> <reply>: one of this para-vet's farmers answered a follow-up through them.
 * Returns the farmer and the reply, so the receptionist can process it as if the farmer sent it.
 */
export async function findRelayedFarmer(paravet, digits) {
  const linked = await Farmer.find({ linkedParavet: paravet._id }).lean();
  const matches = linked.filter((f) => f.phone.endsWith(digits));
  return matches.length === 1 ? matches[0] : null; // ambiguous or unknown: refuse, never guess
}
