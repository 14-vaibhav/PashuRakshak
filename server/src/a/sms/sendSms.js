// SMS for farmers without a smartphone (contract addition, agreed by A and B).
// sendSms(to, text, { key, vars }) -> message id. Throws SmsNotSentError when SMS cannot be used for this
// message (provider off, or no DLT template for this sentence); B then relays it through the para-vet.
//
// India: every SMS must match a DLT-registered template. So a message is sent by SMS only when its
// sentence key has a template id in SMS_TEMPLATES; the template's variables are the sentence's {placeholders}.
//
// MSG91 request shape: UNVERIFIED against MSG91's live API reference (their docs page renders only in a
// browser). That is why SMS_DRY_RUN defaults to true: it logs the exact request instead of sending it.
// Before switching dry-run off, compare that request with the API tester in the MSG91 dashboard.
import axios from 'axios';
import { config } from '../../shared/config.js';

export class SmsNotSentError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SmsNotSentError';
  }
}

const MSG91_FLOW_URL = 'https://control.msg91.com/api/v5/flow';

/** The request we would send to MSG91 (exported for tests and for the dry-run log). */
export function buildMsg91Request(to, templateId, vars = {}) {
  const recipient = { mobiles: String(to) }; // WhatsApp-style number: country code, no '+', e.g. 919876543210
  for (const [k, v] of Object.entries(vars)) recipient[k] = v == null ? '' : String(v);
  return {
    url: MSG91_FLOW_URL,
    headers: { authkey: config.sms.apiKey, 'content-type': 'application/json', accept: 'application/json' },
    body: { template_id: templateId, short_url: '0', recipients: [recipient] },
  };
}

export async function sendSms(to, text, { key, vars } = {}) {
  const s = config.sms;
  if (!s.provider) throw new SmsNotSentError('SMS is off (SMS_PROVIDER not set)');
  if (s.provider !== 'msg91') throw new SmsNotSentError(`Unknown SMS_PROVIDER "${s.provider}" (supported: msg91)`);
  if (!s.apiKey) throw new SmsNotSentError('SMS_API_KEY is missing');
  const templateId = key ? s.templates[key] : undefined;
  if (!templateId) throw new SmsNotSentError(`No DLT template for "${key ?? 'this message'}" in SMS_TEMPLATES`);

  const req = buildMsg91Request(to, templateId, vars);
  if (s.dryRun) {
    console.log('[sms dry-run] would POST', req.url, JSON.stringify(req.body), '| text:', text);
    return `dryrun-${Date.now()}`;
  }

  // One retry on a network error or 5xx, then throw (contract 5.4).
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await axios.post(req.url, req.body, { headers: req.headers, timeout: 10000 });
      if (res.data?.type && res.data.type !== 'success') {
        throw new Error(`MSG91 refused the SMS: ${JSON.stringify(res.data).slice(0, 200)}`);
      }
      return String(res.data?.message ?? res.data?.request_id ?? 'sent');
    } catch (err) {
      const status = err.response?.status;
      const retryable = !status || status >= 500;
      if (attempt >= 2 || !retryable) throw err;
    }
  }
}
