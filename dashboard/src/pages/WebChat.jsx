// The public website chat (/chat): talk to PashuRakshak in the browser, the way farmers do on WhatsApp.
// It is the SAME bot (server: b/api/webchat.js -> the receptionist): same questions, same vet-reviewed
// sentences, same emergency help. Nothing here writes advice. This page only shows the bot's words,
// reads them aloud with the browser's own voice, and sends what the person types, taps, says or photographs.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Loader2, Mic, MicOff, RotateCcw, Send, Volume2, VolumeX } from 'lucide-react';
import { Logo } from '../components/Shell.jsx';

const LANGS = [
  { id: 'en', name: 'English', speech: 'en-IN' },
  { id: 'hi', name: 'हिन्दी', speech: 'hi-IN' },
  { id: 'kn', name: 'ಕನ್ನಡ', speech: 'kn-IN' },
];
const speechLang = (lang) => LANGS.find((l) => l.id === lang)?.speech ?? 'en-IN';

// The page's own buttons and hints (not health advice: every answer comes from the bot).
// DRAFT Hindi / Kannada: to be checked by a native speaker, like the dashboard's words.
const UI = {
  en: {
    choose: 'Choose your language', start: 'Ask about your animal’s health and medicines.', type: 'Type a message…',
    send: 'Send', photo: 'Send a photo of the medicine', speak: 'Speak', listening: 'Listening… tap again to stop',
    readAloud: 'Read replies aloud', mute: 'Stop reading aloud', newChat: 'New chat', play: 'Listen',
    noVoice: 'This device has no voice for this language. The text is shown instead.', ended: 'This chat has ended. Please start a new one.',
    error: 'Could not send. Check your internet and try again.', you: 'You', photoSent: 'Photo sent', helpline: 'Animal emergency? Call 1962',
  },
  hi: {
    choose: 'अपनी भाषा चुनें', start: 'अपने पशु की सेहत और दवाइयों के बारे में पूछें।', type: 'संदेश लिखें…',
    send: 'भेजें', photo: 'दवा की फ़ोटो भेजें', speak: 'बोलें', listening: 'सुन रहे हैं… रोकने के लिए फिर दबाएँ',
    readAloud: 'जवाब बोलकर सुनाएँ', mute: 'बोलना बंद करें', newChat: 'नई बातचीत', play: 'सुनें',
    noVoice: 'इस फ़ोन में इस भाषा की आवाज़ नहीं है। जवाब लिखा हुआ दिखेगा।', ended: 'यह बातचीत खत्म हो गई। नई शुरू करें।',
    error: 'भेजा नहीं जा सका। इंटरनेट देखकर फिर कोशिश करें।', you: 'आप', photoSent: 'फ़ोटो भेजी गई', helpline: 'Animal emergency? Call 1962',
  },
  kn: {
    choose: 'ನಿಮ್ಮ ಭಾಷೆಯನ್ನು ಆರಿಸಿ', start: 'ನಿಮ್ಮ ಪ್ರಾಣಿಯ ಆರೋಗ್ಯ ಮತ್ತು ಔಷಧಿಗಳ ಬಗ್ಗೆ ಕೇಳಿ.', type: 'ಸಂದೇಶ ಬರೆಯಿರಿ…',
    send: 'ಕಳುಹಿಸಿ', photo: 'ಔಷಧಿಯ ಫೋಟೋ ಕಳುಹಿಸಿ', speak: 'ಮಾತನಾಡಿ', listening: 'ಕೇಳುತ್ತಿದೆ… ನಿಲ್ಲಿಸಲು ಮತ್ತೆ ಒತ್ತಿ',
    readAloud: 'ಉತ್ತರಗಳನ್ನು ಓದಿ ಹೇಳಿ', mute: 'ಓದುವುದನ್ನು ನಿಲ್ಲಿಸಿ', newChat: 'ಹೊಸ ಮಾತುಕತೆ', play: 'ಕೇಳಿ',
    noVoice: 'ಈ ಸಾಧನದಲ್ಲಿ ಈ ಭಾಷೆಯ ಧ್ವನಿ ಇಲ್ಲ. ಉತ್ತರ ಬರಹದಲ್ಲಿ ಕಾಣುತ್ತದೆ.', ended: 'ಈ ಮಾತುಕತೆ ಮುಗಿದಿದೆ. ಹೊಸದನ್ನು ಶುರುಮಾಡಿ.',
    error: 'ಕಳುಹಿಸಲು ಆಗಲಿಲ್ಲ. ಇಂಟರ್ನೆಟ್ ನೋಡಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.', you: 'ನೀವು', photoSent: 'ಫೋಟೋ ಕಳುಹಿಸಲಾಗಿದೆ', helpline: 'Animal emergency? Call 1962',
  },
};

const STORE = 'pr.chat'; // { token, lang } on this browser only
const load = () => { try { return JSON.parse(localStorage.getItem(STORE)) ?? null; } catch { return null; } };
const save = (v) => { try { if (v) localStorage.setItem(STORE, JSON.stringify(v)); else localStorage.removeItem(STORE); } catch { /* private mode */ } };

async function call(path, { token, body } = {}) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { 'x-chat-token': token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'failed'), { status: res.status });
  return data;
}

/** What is read aloud: the farmer's language only (no "(English …)" copy, no emoji or symbols). */
export function spokenText(text, lang) {
  let lines = String(text ?? '').split('\n');
  if (lang !== 'en') lines = lines.filter((l) => !/^\s*\(.*\)\s*$/.test(l));
  return lines.join('. ')
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
    .replace(/[•*_#>]/g, ' ')
    .replace(/\s*\.\s*\./g, '.')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The browser's voice for a language, or null when the device has none (Kannada often is missing). */
function voiceFor(lang) {
  const synth = window.speechSynthesis;
  if (!synth) return null;
  const want = speechLang(lang).toLowerCase();
  const voices = synth.getVoices();
  return voices.find((v) => v.lang.toLowerCase().replace('_', '-') === want)
    ?? voices.find((v) => v.lang.toLowerCase().startsWith(want.slice(0, 2))) ?? null;
}

/** The language a text is actually written in, from its letters (a Hindi chat can still get an English line). */
export function scriptLang(text) {
  if (/[ಀ-೿]/.test(text)) return 'kn';
  if (/[ऀ-ॿ]/.test(text)) return 'hi';
  return 'en';
}

/**
 * Reads bot messages aloud, one after another, with the voice for the letters they are written in.
 * Returns false when the device has no voice for those letters (the page then says so).
 */
function sayAloud(items, chatLang, setPlaying) {
  const synth = window.speechSynthesis;
  if (!synth) return false;
  synth.cancel();
  let ok = true;
  for (const m of items) {
    const words = spokenText(m.text, chatLang);
    if (!words) continue;
    const lang = scriptLang(words);
    const voice = voiceFor(lang);
    if (!voice && lang !== 'en') { ok = false; continue; }
    const u = new SpeechSynthesisUtterance(words);
    u.lang = speechLang(lang);
    if (voice) u.voice = voice;
    u.rate = 0.95;
    u.onstart = () => setPlaying(m.id);
    u.onend = () => setPlaying((p) => (p === m.id ? null : p));
    u.onerror = () => setPlaying((p) => (p === m.id ? null : p));
    synth.speak(u);
  }
  return ok;
}

/** Shrinks a photo to at most 1280 px and JPEG, so it uploads fast and stays under the size limit. */
async function shrinkPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = url; });
    const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.82);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function LanguagePicker({ onPick, busy, error }) {
  useEffect(() => { delete document.documentElement.dataset.theme; }, []);
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-gradient-to-b from-emerald-900 to-emerald-700 px-5 py-10 text-white">
      <Logo />
      <p className="mt-6 max-w-sm text-center text-emerald-100">
        {UI.en.start}<br /><span className="text-sm">{UI.hi.start}</span><br /><span className="text-sm">{UI.kn.start}</span>
      </p>
      <div className="mt-8 w-full max-w-sm rounded-3xl bg-white p-6 text-slate-800 shadow-2xl">
        <h1 className="text-center text-lg font-bold">{UI.en.choose}</h1>
        <p className="text-center text-sm text-slate-500">{UI.hi.choose} · {UI.kn.choose}</p>
        <div className="mt-5 grid gap-3">
          {LANGS.map((l) => (
            <button key={l.id} type="button" disabled={busy} onClick={() => onPick(l.id)}
              className="flex items-center justify-between rounded-2xl border-2 border-emerald-100 px-5 py-4 text-left text-lg font-bold transition hover:border-emerald-500 hover:bg-emerald-50 disabled:opacity-50">
              {l.name}
              {busy === l.id ? <Loader2 className="animate-spin text-emerald-600" size={20} /> : <span className="text-emerald-600" aria-hidden>→</span>}
            </button>
          ))}
        </div>
        {error && <p role="alert" className="mt-4 text-center text-sm font-semibold text-red-700">{error}</p>}
      </div>
      <a href="tel:1962" className="mt-8 text-sm font-semibold text-marigold underline-offset-4 hover:underline">🚨 {UI.en.helpline}</a>
    </div>
  );
}

function Bubble({ m, ui, latestQuestion, onChoose, onPlay, playing, busy }) {
  const mine = m.from === 'you';
  const hasOptions = !mine && m.options.length > 0;
  const urgent = !mine && /1962/.test(m.text);
  return (
    <li className={`flex animate-rise ${mine ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[85%] sm:max-w-[70%] ${mine ? 'items-end' : 'items-start'} flex flex-col gap-1.5`}>
        <div className={`rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed shadow-sm ${mine
          ? 'rounded-br-md bg-emerald-600 text-white'
          : `rounded-bl-md bg-white text-slate-800 ${urgent ? 'border-l-4 border-red-600' : ''}`}`}>
          {m.kind === 'image' && <div className="mb-1 flex items-center gap-1.5 font-semibold"><Camera size={16} aria-hidden /> {ui.photoSent}</div>}
          {m.text && <p className="whitespace-pre-line break-words">{m.text}</p>}
        </div>
        {hasOptions && (
          <div className={`flex flex-wrap gap-2 ${m.kind === 'list' ? 'max-w-full' : ''}`}>
            {m.options.map((o) => (
              <button key={o.id} type="button" disabled={!latestQuestion || busy} onClick={() => onChoose(o)}
                className="rounded-full border border-emerald-300 bg-white px-4 py-2 text-sm font-semibold text-emerald-800 shadow-sm transition hover:bg-emerald-50 disabled:cursor-default disabled:opacity-45">
                {o.title}
              </button>
            ))}
          </div>
        )}
        {!mine && m.text && (
          <button type="button" onClick={() => onPlay(m)} aria-label={ui.play}
            className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold transition ${playing ? 'bg-emerald-100 text-emerald-800' : 'text-slate-400 hover:text-emerald-700'}`}>
            <Volume2 size={14} aria-hidden /> {ui.play}
          </button>
        )}
      </div>
    </li>
  );
}

export default function WebChat() {
  const [chat, setChat] = useState(load); // { token, lang } or null
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false); // waiting for the bot
  const [starting, setStarting] = useState(null);
  const [error, setError] = useState('');
  const [aloud, setAloud] = useState(() => localStorage.getItem('pr.chat.aloud') !== 'off');
  const [playing, setPlaying] = useState(null);
  const [listening, setListening] = useState(false);
  const [notice, setNotice] = useState('');
  const box = useRef(null);
  const lastAt = useRef(null);
  const spoken = useRef(new Set()); // bot messages already read aloud
  const recog = useRef(null);
  const photoInput = useRef(null);

  const lang = chat?.lang ?? 'en';
  const ui = UI[lang];
  const canListen = typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

  const speak = useCallback((m) => {
    if (!sayAloud([m], lang, setPlaying)) setNotice(ui.noVoice);
  }, [lang, ui.noVoice]);

  // New messages from the server (after the last one we have). Reads new bot replies aloud, in order.
  const refresh = useCallback(async () => {
    if (!chat) return;
    try {
      const q = lastAt.current ? `?after=${encodeURIComponent(lastAt.current)}` : '';
      const { messages: fresh } = await call(`/api/web/messages${q}`, { token: chat.token });
      if (!fresh.length) return;
      lastAt.current = fresh.at(-1).at;
      setMessages((old) => {
        const seen = new Set(old.map((x) => x.id));
        return [...old, ...fresh.filter((x) => !seen.has(x.id))];
      });
      const firstLoad = spoken.current.size === 0 && fresh.length > 2;
      const toSay = fresh.filter((x) => x.from === 'bot' && x.text && !spoken.current.has(x.id));
      toSay.forEach((x) => spoken.current.add(x.id));
      // On a reload, do not read the whole old chat aloud: only what arrives from now on.
      if (aloud && !firstLoad && toSay.length && !sayAloud(toSay, lang, setPlaying)) setNotice(ui.noVoice);
    } catch (e) {
      if (e.status === 401) { save(null); setChat(null); setMessages([]); setError(UI[lang].ended); }
    }
  }, [chat, aloud, lang, ui.noVoice]);

  // Load the chat, then look for new messages every 5 s (check-ins and follow-ups arrive later).
  useEffect(() => {
    if (!chat) return undefined;
    refresh();
    const id = setInterval(refresh, 5000);
    return () => clearInterval(id);
  }, [chat, refresh]);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight, behavior: 'smooth' }); }, [messages.length, busy]);
  useEffect(() => { localStorage.setItem('pr.chat.aloud', aloud ? 'on' : 'off'); if (!aloud) window.speechSynthesis?.cancel(); }, [aloud]);
  useEffect(() => { window.speechSynthesis?.getVoices(); }, []); // some browsers load voices late
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  // Its own look: the dashboard's dark mode (pr.theme) re-maps the colours, so the chat always stays light.
  useEffect(() => { delete document.documentElement.dataset.theme; document.title = 'PashuRakshak chat'; }, []);

  async function start(l) {
    setStarting(l);
    setError('');
    try {
      const { token } = await call('/api/web/start', { body: { lang: l } });
      const c = { token, lang: l };
      save(c);
      lastAt.current = null;
      spoken.current = new Set(['-']); // not a reload: read the first replies aloud
      setMessages([]);
      setChat(c);
    } catch (e) {
      setError(e.status === 429 ? e.message : UI[l].error);
    } finally {
      setStarting(null);
    }
  }

  async function send(body) {
    if (busy || !chat) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await call('/api/web/send', { token: chat.token, body });
      await refresh();
    } catch (e) {
      if (e.status === 401) { save(null); setChat(null); setMessages([]); setError(ui.ended); }
      else setError(e.status === 413 || e.status === 400 || e.status === 429 ? e.message : ui.error);
    } finally {
      setBusy(false);
    }
  }

  const submitText = (e) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setText('');
    send({ text: t });
  };

  async function onPhoto(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      send({ photo: await shrinkPhoto(file) });
    } catch {
      setError(ui.error);
    }
  }

  function toggleMic() {
    if (listening) { recog.current?.stop(); return; }
    const R = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!R) return;
    window.speechSynthesis?.cancel();
    const r = new R();
    r.lang = speechLang(lang);
    r.interimResults = true;
    r.maxAlternatives = 1;
    let heard = '';
    r.onresult = (ev) => {
      heard = Array.from(ev.results).map((x) => x[0].transcript).join(' ');
      setText(heard);
    };
    r.onerror = () => setListening(false);
    r.onend = () => {
      setListening(false);
      if (heard.trim()) { setText(''); send({ text: heard.trim() }); }
    };
    recog.current = r;
    setListening(true);
    r.start();
  }

  function newChat() {
    window.speechSynthesis?.cancel();
    save(null);
    setChat(null);
    setMessages([]);
    setError('');
    setNotice('');
  }

  if (!chat) return <LanguagePicker onPick={start} busy={starting} error={error} />;

  // Only the newest question's buttons can be tapped, and only until the person has answered it.
  const qIndex = messages.findLastIndex((m) => m.from === 'bot' && m.options.length);
  const latestQuestion = qIndex >= 0 && !messages.slice(qIndex + 1).some((m) => m.from === 'you') ? messages[qIndex].id : null;

  return (
    <div className="flex h-[100dvh] flex-col bg-[#ece7df]">
      <header className="flex items-center gap-3 bg-emerald-900 px-4 py-3 text-white shadow-md">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-marigold text-xl" aria-hidden>🐄</span>
        <div className="min-w-0 flex-1">
          <div className="font-display text-lg font-bold leading-tight">PashuRakshak</div>
          <div className="truncate text-xs text-emerald-200">{busy ? '…' : LANGS.find((l) => l.id === lang)?.name}</div>
        </div>
        <button type="button" onClick={() => setAloud((a) => !a)} aria-pressed={aloud} title={aloud ? ui.mute : ui.readAloud}
          className="rounded-full p-2 hover:bg-white/10" aria-label={aloud ? ui.mute : ui.readAloud}>
          {aloud ? <Volume2 size={20} /> : <VolumeX size={20} />}
        </button>
        <button type="button" onClick={newChat} aria-label={ui.newChat} title={ui.newChat} className="flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-semibold hover:bg-white/10">
          <RotateCcw size={16} aria-hidden /> <span className="hidden sm:inline">{ui.newChat}</span>
        </button>
      </header>

      <ul ref={box} aria-live="polite" className="flex-1 space-y-3 overflow-y-auto px-3 py-4 sm:px-[max(1.5rem,calc((100%-48rem)/2))]">
        {messages.map((m) => (
          <Bubble key={m.id} m={m} ui={ui} busy={busy} playing={playing === m.id}
            latestQuestion={m.id === latestQuestion} onChoose={(o) => send({ buttonId: o.id, title: o.title })} onPlay={speak} />
        ))}
        {(busy || messages.length === 0) && (
          <li className="flex justify-start" aria-label="…">
            <span className="flex gap-1 rounded-2xl rounded-bl-md bg-white px-4 py-3 shadow-sm">
              {[0, 1, 2].map((i) => <span key={i} className="h-2 w-2 animate-bounce rounded-full bg-slate-400" style={{ animationDelay: `${i * 0.15}s` }} />)}
            </span>
          </li>
        )}
      </ul>

      {(error || notice) && (
        <p role="alert" className={`px-4 py-2 text-center text-sm font-semibold ${error ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'}`}>{error || notice}</p>
      )}

      <form onSubmit={submitText} className="flex items-end gap-2 bg-[#f6f3ee] px-3 py-3 sm:px-[max(1.5rem,calc((100%-48rem)/2))]">
        <input ref={photoInput} type="file" accept="image/*" capture="environment" className="hidden" onChange={onPhoto} />
        <button type="button" onClick={() => photoInput.current?.click()} disabled={busy} title={ui.photo} aria-label={ui.photo}
          className="rounded-full p-3 text-slate-600 hover:bg-slate-200 disabled:opacity-40">
          <Camera size={22} />
        </button>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={listening ? ui.listening : ui.type} maxLength={1000}
          className="min-w-0 flex-1 rounded-full border border-slate-200 bg-white px-4 py-3 text-[15px] outline-none focus:border-emerald-500" />
        {text.trim() || !canListen ? (
          <button type="submit" disabled={busy || !text.trim()} aria-label={ui.send}
            className="rounded-full bg-emerald-700 p-3 text-white shadow hover:bg-emerald-800 disabled:opacity-40">
            <Send size={20} />
          </button>
        ) : (
          <button type="button" onClick={toggleMic} disabled={busy} aria-label={listening ? ui.listening : ui.speak} aria-pressed={listening}
            className={`rounded-full p-3 text-white shadow disabled:opacity-40 ${listening ? 'animate-pulse bg-red-600' : 'bg-emerald-700 hover:bg-emerald-800'}`}>
            {listening ? <MicOff size={20} /> : <Mic size={20} />}
          </button>
        )}
      </form>
      <a href="tel:1962" className="bg-[#f6f3ee] pb-3 text-center text-xs font-semibold text-red-700">🚨 {UI.en.helpline}</a>
    </div>
  );
}
