// `npm run wa:check` - is the WhatsApp connection ready? Works on Windows and Mac (plain Node, no shell).
//   npm run wa:check                          settings, token, phone number ID, app subscription
//   npm run wa:check -- --subscribe           also subscribe the app to the WhatsApp account's webhooks
//   npm run wa:check -- --send 919876543210   also send Meta's hello_world template to that number
// Prints PASS or FAIL for each check, with a plain-English fix. Never prints the token or the app secret.
import { pathToFileURL } from 'node:url';

export const REQUIRED = ['WA_TOKEN', 'WA_PHONE_NUMBER_ID', 'WA_VERIFY_TOKEN', 'WA_APP_SECRET', 'WA_WABA_ID'];

const last4 = (n) => `••••${String(n).slice(-4)}`;

/**
 * Runs every check. env: the settings (process.env); args: command-line words;
 * fetchFn: fetch (tests pass a fake Meta); log: where lines go. Returns { ok, results }.
 */
export async function runChecks({ env = process.env, args = [], fetchFn = fetch, log = console.log } = {}) {
  const results = [];
  const secrets = [env.WA_TOKEN, env.WA_APP_SECRET].filter(Boolean);
  const clean = (s) => secrets.reduce((t, x) => t.split(x).join('***'), String(s ?? ''));
  const report = (ok, name, detail, fix) => {
    results.push({ ok, name });
    log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` - ${clean(detail)}` : ''}`);
    if (!ok && fix) log(`      Fix: ${fix}`);
  };
  const version = env.WA_API_VERSION || 'v25.0';
  const graph = async (path, { method = 'GET', body } = {}) => {
    try {
      const res = await fetchFn(`https://graph.facebook.com/${version}/${path}`, {
        method,
        headers: { Authorization: `Bearer ${env.WA_TOKEN}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok && !data.error, data, error: data.error };
    } catch (err) {
      return { ok: false, data: {}, error: { message: `could not reach Meta (${err.message})` } };
    }
  };

  // (a) Settings
  const missing = REQUIRED.filter((k) => !String(env[k] ?? '').trim());
  report(!missing.length, 'Settings in server/.env', missing.length ? `missing: ${missing.join(', ')}` : 'all present',
    'Open server/.env and fill in each missing name (see server/.env.example for where each value comes from).');

  if (!env.WA_TOKEN) {
    log('      Stopping: every other check needs WA_TOKEN.');
    return { ok: false, results };
  }

  // (b) Token and phone number ID
  const me = await graph('me?fields=id,name');
  const expired = me.error?.code === 190;
  report(me.ok, 'Access token', me.ok ? 'Meta accepts it' : me.error?.message,
    expired
      ? 'The token has expired. Make a new one (developers.facebook.com -> your app -> WhatsApp -> API Setup -> Generate access token) and paste it into server/.env as WA_TOKEN, then restart the server.'
      : 'Copy the token again from WhatsApp -> API Setup into server/.env as WA_TOKEN (no quotes, no spaces).');

  if (env.WA_PHONE_NUMBER_ID) {
    const phone = await graph(`${env.WA_PHONE_NUMBER_ID}?fields=display_phone_number,verified_name,quality_rating`);
    report(phone.ok, 'Phone number ID',
      phone.ok ? `${phone.data.verified_name ?? 'number'} (${last4(phone.data.display_phone_number ?? '')})` : phone.error?.message,
      me.ok
        ? 'Copy "Phone number ID" (not the phone number itself) from WhatsApp -> API Setup into server/.env as WA_PHONE_NUMBER_ID.'
        : 'Fix the access token first; this check needs it.');
  }

  // (c) App subscribed to the WhatsApp Business Account (without it, no messages reach the webhook)
  if (env.WA_WABA_ID) {
    if (args.includes('--subscribe')) {
      const sub = await graph(`${env.WA_WABA_ID}/subscribed_apps`, { method: 'POST' });
      report(sub.ok, 'Subscribe the app to the WhatsApp account', sub.ok ? 'done' : sub.error?.message,
        'Check WA_WABA_ID (WhatsApp -> API Setup -> "WhatsApp Business Account ID") and that the token belongs to this app.');
    }
    const list = await graph(`${env.WA_WABA_ID}/subscribed_apps`);
    const apps = Array.isArray(list.data?.data) ? list.data.data : [];
    report(list.ok && apps.length > 0, 'App subscribed to webhooks',
      list.ok ? (apps.length ? `${apps.length} app(s) subscribed` : 'no app is subscribed') : list.error?.message,
      list.ok ? 'Run: npm run wa:check -- --subscribe' : 'Check WA_WABA_ID in server/.env (WhatsApp -> API Setup -> "WhatsApp Business Account ID").');
  }

  // (d) Optional: a real test message
  const i = args.indexOf('--send');
  if (i > -1) {
    const to = String(args[i + 1] ?? '').replace(/\D/g, '');
    if (!to) {
      report(false, 'Send hello_world', 'no number given', 'Run: npm run wa:check -- --send 91XXXXXXXXXX (country code, no + or spaces).');
    } else {
      const sent = await graph(`${env.WA_PHONE_NUMBER_ID}/messages`, {
        method: 'POST',
        body: { messaging_product: 'whatsapp', to, type: 'template', template: { name: 'hello_world', language: { code: 'en_US' } } },
      });
      report(sent.ok, `Send hello_world to ${last4(to)}`, sent.ok ? 'accepted by Meta: check the phone' : sent.error?.message,
        sent.error?.code === 131030
          ? 'This number is not on the test number\'s allowed list: WhatsApp -> API Setup -> "To" -> Manage phone number list -> add it.'
          : 'Check the number (country code first) and that the token and phone number ID passed above.');
    }
  }

  const ok = results.every((r) => r.ok);
  log(ok ? '\nAll checks passed.' : '\nSome checks failed: see the fixes above.');
  return { ok, results };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await import('dotenv/config');
  const { ok } = await runChecks({ args: process.argv.slice(2) });
  process.exitCode = ok ? 0 : 1;
}
