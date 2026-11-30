// Small helper for calls to Meta's Graph API: auth header, base URL and
// "retry once on a 5xx or network error, then throw" (PRD 5.4).
import axios from 'axios';
import { config } from '../../shared/config.js';

export const graphBase = () => `https://graph.facebook.com/${config.wa.apiVersion}`;

export const authHeader = () => ({ Authorization: `Bearer ${config.wa.token}` });

function isRetryable(err) {
  if (!err.response) return true; // network error, timeout, DNS...
  return err.response.status >= 500;
}

function describe(err) {
  const status = err.response?.status;
  const metaMsg = err.response?.data?.error?.message;
  return status ? `HTTP ${status}${metaMsg ? `: ${metaMsg}` : ''}` : err.message;
}

// Runs an axios request config, retrying once if the failure looks temporary.
// reqConfig may be a function returning the config, so a body (like a form
// upload) can be rebuilt fresh for the retry.
export async function graphRequest(reqConfig, label = 'graph request') {
  const attempt = () => {
    const c = typeof reqConfig === 'function' ? reqConfig() : reqConfig;
    return axios({ timeout: 15000, ...c, headers: { ...authHeader(), ...c.headers } });
  };
  try {
    return await attempt();
  } catch (err) {
    if (!isRetryable(err)) throw new Error(`[whatsapp] ${label} failed: ${describe(err)}`);
    try {
      return await attempt();
    } catch (err2) {
      throw new Error(`[whatsapp] ${label} failed after retry: ${describe(err2)}`);
    }
  }
}
