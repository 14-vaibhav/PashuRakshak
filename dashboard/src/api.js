// Relative URLs only: the Vite proxy forwards /api, /demo and /uploads to the server on :3000.
import { useCallback, useEffect, useRef, useState } from 'react';

// The session cookie is httpOnly and same-origin, so the browser sends it by itself.
// A 401 means the session ended (expired, signed out elsewhere): tell the app so it shows the sign-in page.
export const UNAUTHORIZED_EVENT = 'pr:unauthorized';
function noteStatus(res, url) {
  if (res.status === 401 && !url.startsWith('/api/auth/')) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
}

export async function getJson(url) {
  const res = await fetch(url, { credentials: 'same-origin' });
  noteStatus(res, url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error || `${res.status} ${res.statusText}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

export async function postJson(url, data) {
  const res = await fetch(url, {
    method: 'POST',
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
export const titleCase = (s) => (s ? String(s).toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : '—');
