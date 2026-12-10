// Turns Meta's raw webhook JSON into the flat Message shape from PRD section 5.3.
// Returns null for status updates (sent / delivered / read) and empty bodies.

export function parseIncoming(body) {
  const m = body?.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
  return m ? parseMessage(m) : null;
}

/** Every message in one webhook body: all entries, all changes, all messages (Meta may batch them). */
export function parseAllIncoming(body) {
  const out = [];
  for (const entry of Array.isArray(body?.entry) ? body.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      for (const m of Array.isArray(change?.value?.messages) ? change.value.messages : []) out.push(parseMessage(m));
    }
  }
  return out;
}

/** Every delivery status (sent / delivered / read / failed) in one webhook body. */
export function parseStatuses(body) {
  const out = [];
  for (const entry of Array.isArray(body?.entry) ? body.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      for (const s of Array.isArray(change?.value?.statuses) ? change.value.statuses : []) out.push(s);
    }
  }
  return out;
}

function parseMessage(m) {
  const base = {
    from: String(m.from),
    id: String(m.id),
    timestamp: Number(m.timestamp) || 0,
  };

  switch (m.type) {
    case 'text':
      return { ...base, type: 'text', text: m.text?.body ?? '' };

    case 'image':
      return { ...base, type: 'image', mediaId: m.image?.id, text: m.image?.caption };

    // Voice notes arrive as type 'audio' with audio.voice = true.
    case 'audio':
      return { ...base, type: 'audio', mediaId: m.audio?.id };

    case 'interactive': {
      const i = m.interactive ?? {};
      if (i.type === 'button_reply') {
        return { ...base, type: 'button', buttonId: i.button_reply?.id, text: i.button_reply?.title };
      }
      if (i.type === 'list_reply') {
        return { ...base, type: 'list', buttonId: i.list_reply?.id, text: i.list_reply?.title };
      }
      return { ...base, type: 'unsupported' };
    }

    // Quick-reply button on a template message.
    case 'button':
      return { ...base, type: 'button', buttonId: m.button?.payload, text: m.button?.text };

    // A shared location (contract addition, agreed): stays type 'unsupported', plus { lat, lng } when the
    // numbers are valid. B saves it so the village map can show where a case came from.
    case 'location': {
      const lat = Number(m.location?.latitude);
      const lng = Number(m.location?.longitude);
      const ok = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
      return ok ? { ...base, type: 'unsupported', location: { lat, lng } } : { ...base, type: 'unsupported' };
    }

    default:
      return { ...base, type: 'unsupported' };
  }
}
