// Owned by B. The village alert, for every phone. Person A's Watchtower decides whether there is a possible
// outbreak (3 similar cases within 5 km in 7 days) and tells the people on WhatsApp. Farmers with a basic
// phone are told here, through B's channel layer (SMS / call, or their para-vet).
import { Farmer } from '../../db/models.js';
import { checkVillageAlert } from '../../../integration/personA.js';
import { say } from '../messages.js';

export async function raiseVillageAlert({ village, signCategory, force }) {
  const r = await checkVillageAlert({ village, signCategory, ...(force ? { force } : {}) });
  if (!r?.alert) return r;
  const near = r.alert.villages?.length ? r.alert.villages : [village];
  const people = await Farmer.find({ village: { $in: near }, role: 'farmer', channel: { $in: ['sms', 'ivr'] } });
  for (const f of people) {
    try {
      await say(f, f.village === village ? 'ALERT_NEIGHBOUR' : 'ALERT_NEARBY', { village }, { voice: true });
    } catch (err) {
      console.error(`[village alert] could not tell ${f.phone}`, err.message);
    }
  }
  return r;
}
