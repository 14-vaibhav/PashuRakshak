// Turns Meta's raw webhook JSON into the flat Message shape from PRD section 5.3.
// Returns null for status updates (sent / delivered / read) and empty bodies.

export function parseIncoming(body) {
  const value = body?.entry?.[0]?.changes?.[0]?.value;
  const m = value?.messages?.[0];
  if (!m) return null;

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

    default:
      return { ...base, type: 'unsupported' };
  }
}
