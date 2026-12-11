// Relative URLs only: the Vite proxy forwards /api, /demo and /uploads to the server on :3000.
import { useCallback, useEffect, useRef, useState } from 'react';
import { translate } from './i18n.js';

// The session cookie is httpOnly and same-origin, so the browser sends it by itself.
// A 401 means the session ended (expired, signed out elsewhere): tell the app so it shows the sign-in page.
export const UNAUTHORIZED_EVENT = 'pr:unauthorized';
function noteStatus(res, url) {
  if (res.status === 401 && !url.startsWith('/api/auth/')) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
}

// Is the server (and its database) answering? The app shows "Live" or a "Reconnecting" banner.
const CONNECTION_EVENT = 'pr:connection';
let online = true;
function noteConnection(ok) {
  if (ok === online) return;
  online = ok;
  window.dispatchEvent(new CustomEvent(CONNECTION_EVENT, { detail: ok }));
}
export function useOnline() {
  const [ok, setOk] = useState(online);
  useEffect(() => {
    const on = (e) => setOk(e.detail);
    window.addEventListener(CONNECTION_EVENT, on);
    return () => window.removeEventListener(CONNECTION_EVENT, on);
  }, []);
  return ok;
}

export async function getJson(url) {
  let res;
  try {
    // When the database is unreachable the server can hang: give up after 12 s instead of loading for ever.
    res = await fetch(url, { credentials: 'same-origin', signal: AbortSignal.timeout(12000) });
  } catch {
    noteConnection(false);
    const err = new Error('the server or the database is not answering');
    err.offline = true;
    throw err;
  }
  noteConnection(res.status < 500);
  noteStatus(res, url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error || `${res.status} ${res.statusText}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

export const deleteJson = (url) => postJson(url, undefined, 'DELETE');

export async function postJson(url, data, method = 'POST') {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: data ? { 'content-type': 'application/json' } : {},
    body: data ? JSON.stringify(data) : undefined,
  });
  noteStatus(res, url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error || `${res.status} ${res.statusText}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

/** Loads a URL, and re-loads it every `everyMs` (0 = once). */
export function usePoll(url, everyMs = 0) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const alive = useRef(true);

  const load = useCallback(async () => {
    if (!url) return;
    try {
      const data = await getJson(url);
      if (alive.current) setState({ data, error: null, loading: false });
    } catch (error) {
      if (alive.current) setState((s) => ({ ...s, error, loading: false }));
    }
  }, [url]);

  useEffect(() => {
    alive.current = true;
    load();
    const id = everyMs ? setInterval(load, everyMs) : null;
    return () => {
      alive.current = false;
      if (id) clearInterval(id);
    };
  }, [load, everyMs]);

  return { ...state, reload: load };
}

export const fmtDate = (d) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
export const fmtDateTime = (d) =>
  d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
export const timeAgo = (d) => {
  const min = Math.round((Date.now() - new Date(d)) / 60000);
  if (min < 1) return translate('just now');
  if (min < 60) return translate('{n} min ago', { n: min });
  if (min < 24 * 60) return translate('{n} h ago', { n: Math.round(min / 60) });
  const days = Math.round(min / (24 * 60));
  return days === 1 ? translate('yesterday') : translate('{n} days ago', { n: days });
};
export const titleCase = (s) => (s ? String(s).toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : '—');

/** Saves rows as a CSV file (opens in Excel; the BOM keeps Hindi / Kannada letters readable). */
export function downloadCsv(filename, header, rows) {
  const cell = (v) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // never let a spreadsheet run a cell as a formula
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Today's date as YYYY-MM-DD (India time), for file names. */
export const todayIst = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
