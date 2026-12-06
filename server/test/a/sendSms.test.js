// SMS for basic phones (contract addition). Runs in dry-run mode: nothing is sent.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SMS_PROVIDER = 'msg91';
process.env.SMS_API_KEY = 'test-key';
process.env.SMS_TEMPLATES = JSON.stringify({ VERDICT_SAFE: 'tpl-safe', 'CHECKIN_DAY3:Q': 'tpl-day3' });
process.env.SMS_DRY_RUN = 'true';

const { sendSms, buildMsg91Request, SmsNotSentError } = await import('../../src/a/sms/sendSms.js');

test('dry run: a sentence with a DLT template is "sent" without any network call', async () => {
  const id = await sendSms('919876543210', 'text', { key: 'VERDICT_SAFE', vars: { brand: 'X', milkDays: 3 } });
  assert.match(id, /^dryrun-/);
});

test('a sentence without a DLT template is refused with SmsNotSentError (B then relays it)', async () => {
  await assert.rejects(() => sendSms('919876543210', 'text', { key: 'SEE_VET' }), SmsNotSentError);
  await assert.rejects(() => sendSms('919876543210', 'text'), SmsNotSentError);
});

test('the request carries the template id, the number with country code, and the sentence variables as text', () => {
  const r = buildMsg91Request('919876543210', 'tpl-safe', { brand: 'Fakecillin', milkDays: 3, empty: null });
  assert.equal(r.headers.authkey, 'test-key');
  assert.equal(r.body.template_id, 'tpl-safe');
  assert.deepEqual(r.body.recipients, [{ mobiles: '919876543210', brand: 'Fakecillin', milkDays: '3', empty: '' }]);
});
