// Thin wrapper around the ffmpeg program (PRD section 19). No npm wrapper:
// we spawn the real binary, which must be on the PATH (brew install ffmpeg).
import { spawn } from 'node:child_process';
import path from 'node:path';

const TIMEOUT_MS = 30_000; // a stuck conversion must not hang a farmer's reply
const STDERR_MAX = 4000; // keep only the end of ffmpeg's error output

// Voice note from WhatsApp (OGG/Opus) -> what speech-to-text wants.
export const WAV_16K_MONO = Object.freeze(['-ar', '16000', '-ac', '1']);
// Any audio -> a WhatsApp voice note.
export const OGG_OPUS = Object.freeze(['-c:a', 'libopus', '-b:a', '32k', '-ar', '48000', '-ac', '1']);

// Runs: ffmpeg -y -i <input> <args...> <output>. Resolves to the absolute output path.
// `bin` and `timeoutMs` exist for tests only.
export function convert(input, output, args = [], { bin = 'ffmpeg', timeoutMs = TIMEOUT_MS } = {}) {
  if (!input || !output) return Promise.reject(new RangeError('convert needs an input and an output path'));
  if (!Array.isArray(args)) return Promise.reject(new RangeError('convert args must be an array'));

  const argv = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', input, ...args, output];

  return new Promise((resolve, reject) => {
    let stderr = '';
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };

    const child = spawn(bin, argv, { stdio: ['ignore', 'ignore', 'pipe'] });

    // Reject at once on timeout: do not wait for the pipes to close.
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      child.stderr.destroy();
      finish(reject, new Error(`ffmpeg timed out after ${timeoutMs} ms converting ${path.basename(input)}`));
    }, timeoutMs);

    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-STDERR_MAX);
    });

    child.on('error', (err) => {
      if (err.code === 'ENOENT') {
        finish(reject, new Error(`ffmpeg not found on PATH (tried "${bin}"): install it: macOS "brew install ffmpeg", Windows "winget install Gyan.FFmpeg"`));
      } else {
        finish(reject, new Error(`ffmpeg could not start: ${err.message}`));
      }
    });

    child.on('close', (code) => {
      if (code !== 0) return finish(reject, new Error(`ffmpeg exited with code ${code}: ${stderr.trim() || '(no error output)'}`));
      finish(resolve, path.resolve(output));
    });
  });
}

export const toWav16kMono = (input, output, opts) => convert(input, output, [...WAV_16K_MONO], opts);
export const toOggOpus = (input, output, opts) => convert(input, output, [...OGG_OPUS], opts);
