// Outgoing WhatsApp messages: text, reply buttons, lists and voice notes.
// Each returns the WhatsApp message ID (data.messages[0].id).
import { config } from '../../shared/config.js';
import { LIMITS } from '../../shared/constants.js';
import { graphBase, graphRequest } from './graph.js';
import { uploadMedia } from './media.js';

// ---- validation: programming mistakes throw RangeError (PRD 5.4) ----

function checkTo(to) {
  if (typeof to !== 'string' || !/^\d{8,15}$/.test(to)) {
    throw new RangeError(`"to" must be digits with country code and no "+", got: ${to}`);
  }
}

function checkBody(text) {
  if (typeof text !== 'string' || text.length === 0) throw new RangeError('message text must be a non-empty string');
  if (text.length > LIMITS.bodyTextMax) {
    throw new RangeError(`message text is ${text.length} chars, max is ${LIMITS.bodyTextMax}`);
  }
}

export function validateButtons(buttons) {
  if (!Array.isArray(buttons) || buttons.length < 1 || buttons.length > LIMITS.buttonsMax) {
    throw new RangeError(`need 1-${LIMITS.buttonsMax} buttons, got ${buttons?.length}`);
  }
  for (const b of buttons) {
    if (!b?.id || !b?.title) throw new RangeError('every button needs an id and a title');
    if (b.title.length > LIMITS.buttonTitleMax) {
      throw new RangeError(`button title "${b.title}" is over ${LIMITS.buttonTitleMax} chars`);
    }
  }
}

export function validateRows(rows) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > LIMITS.listRowsMax) {
    throw new RangeError(`need 1-${LIMITS.listRowsMax} list rows, got ${rows?.length}`);
  }
  for (const r of rows) {
    if (!r?.id || !r?.title) throw new RangeError('every list row needs an id and a title');
    if (r.title.length > LIMITS.listRowTitleMax) {
      throw new RangeError(`list row title "${r.title}" is over ${LIMITS.listRowTitleMax} chars`);
    }
  }
}

// ---- sending ----

async function post(payload, label) {
  const { data } = await graphRequest(
    {
      method: 'post',
      url: `${graphBase()}/${config.wa.phoneNumberId}/messages`,
      data: { messaging_product: 'whatsapp', ...payload },
    },
    label,
  );
  return data.messages[0].id;
}

export async function sendText(to, text) {
  checkTo(to);
  checkBody(text);
  return post({ to, type: 'text', text: { body: text } }, 'sendText');
}

export async function sendButtons(to, bodyText, buttons) {
  checkTo(to);
  checkBody(bodyText);
  validateButtons(buttons);
  return post(
    {
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: bodyText },
        action: { buttons: buttons.map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title } })) },
      },
    },
    'sendButtons',
  );
}

export async function sendList(to, bodyText, buttonLabel, rows) {
  checkTo(to);
  checkBody(bodyText);
  if (!buttonLabel || buttonLabel.length > LIMITS.buttonTitleMax) {
    throw new RangeError(`list button label must be 1-${LIMITS.buttonTitleMax} chars`);
  }
  validateRows(rows);
  return post(
    {
      to,
      type: 'interactive',
      interactive: {
        type: 'list',
        body: { text: bodyText },
        action: {
          button: buttonLabel,
          sections: [
            {
              title: 'Options',
              rows: rows.map((r) => (r.description ? { id: r.id, title: r.title, description: r.description } : { id: r.id, title: r.title })),
            },
          ],
        },
      },
    },
    'sendList',
  );
}

// filePath is an OGG/Opus file from speak(). Upload it first, then send by media ID.
export async function sendAudio(to, filePath) {
  checkTo(to);
  const mediaId = await uploadMedia(filePath, 'audio/ogg');
  return post({ to, type: 'audio', audio: { id: mediaId } }, 'sendAudio');
}
