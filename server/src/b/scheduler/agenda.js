// Owned by B. Agenda v6 with its own Mongo connection (do not pass mongoose's db).
// Jobs live in MongoDB, so nothing is lost on restart. Never keep timers in memory.
import { Agenda } from 'agenda';
import { MongoBackend } from '@agendajs/mongo-backend';
import { config } from '../../shared/config.js';
import { JOB_NAMES, runJob } from './jobs.js';

let agenda = null;

export function getAgenda() {
  if (!agenda) {
    agenda = new Agenda({
      backend: new MongoBackend({ address: config.mongoUri, collection: 'agendaJobs' }),
      // Demo mode polls every second so "jump to day 3" reaches the phone at once on stage.
      processEvery: config.demoMode ? '1 second' : '30 seconds',
    });
    for (const name of JOB_NAMES) {
      agenda.define(name, async (job) => {
        await runJob(name, job.attrs.data ?? {});
      });
    }
    agenda.on('error', (err) => console.error('[scheduler]', err));
  }
  return agenda;
}

// The scheduler the rest of B calls. Tests swap it with useScheduler() so no Mongo/Agenda is needed.
const real = {
  schedule: (when, name, data) => getAgenda().schedule(when, name, data),
  now: (name, data) => getAgenda().now(name, data),
  cancel: (query) => getAgenda().cancel(query),
};
let active = real;

export const scheduler = {
  schedule: (when, name, data) => active.schedule(when, name, data),
  now: (name, data) => active.now(name, data),
  cancel: (query) => active.cancel(query),
};

/** Tests only: replace the scheduler (pass nothing to restore Agenda). */
export function useScheduler(impl) {
  active = impl ?? real;
}

export async function startScheduler() {
  await getAgenda().start();
  console.log('Scheduler started');
}

export async function stopScheduler() {
  if (agenda) await agenda.stop();
}
