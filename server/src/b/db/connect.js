// Owned by B. Connects to MongoDB and never gives up: if the database is not reachable at start-up
// (Atlas refusing this computer, no internet, the cluster paused), it keeps trying every few seconds and
// explains why, instead of crashing. After the first connection, the driver reconnects by itself.
import mongoose from 'mongoose';

/** A plain-words reason for a failed connection. */
export function whyNotConnected(err) {
  const text = `${err?.message ?? ''} ${err?.cause?.message ?? ''} ${JSON.stringify(err?.reason ?? '')}`;
  if (/whitelist|SSL alert number 80|tlsv1 alert internal error/i.test(text)) {
    return 'Atlas refused this computer: its internet address is not on the Atlas allowed list. '
      + 'Fix: Atlas > Network Access > Add IP Address (Add Current IP Address, or 0.0.0.0/0 for any address).';
  }
  if (/bad auth|authentication failed/i.test(text)) return 'Wrong database username or password in MONGODB_URI (server/.env).';
  if (/ENOTFOUND|querySrv|getaddrinfo|EAI_AGAIN/i.test(text)) return 'The database address could not be found: check the internet connection and MONGODB_URI.';
  if (/ECONNREFUSED/i.test(text)) return 'Nothing is answering at the database address (is local MongoDB running?).';
  return err?.message ?? String(err);
}

let watching = false;
function watchConnection(conn) {
  if (watching) return;
  watching = true;
  conn.on('disconnected', () => console.warn('[db] connection lost: reconnecting by itself...'));
  conn.on('reconnected', () => console.log('[db] reconnected'));
}

/**
 * connectDb(uri): resolves once connected. With { retry: true } (the server) it keeps trying, waiting a
 * little longer each time (5 s, 10 s, 20 s, then every 30 s). Without it (scripts) it stops at the first
 * failure, with the reason in plain words.
 */
export async function connectDb(uri, { retry = false, firstWaitMs = 5000, maxWaitMs = 30000, connect = (u) => mongoose.connect(u), sleep } = {}) {
  const wait = sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  let delay = firstWaitMs;
  for (let attempt = 1; ; attempt++) {
    try {
      await connect(uri);
      console.log(attempt > 1 ? `MongoDB connected (after ${attempt} tries)` : 'MongoDB connected');
      watchConnection(mongoose.connection);
      return mongoose.connection;
    } catch (err) {
      if (!retry) {
        console.error(`[db] could not connect: ${whyNotConnected(err)}`);
        throw err;
      }
      console.error(`[db] could not connect (try ${attempt}): ${whyNotConnected(err)}`);
      console.error(`[db] trying again in ${Math.round(delay / 1000)} s. The server starts by itself once the database answers.`);
      await wait(delay);
      delay = Math.min(delay * 2, maxWaitMs);
    }
  }
}
