// Owned by B. Agenda v6 with its own Mongo connection (do not pass mongoose's db).
import { Agenda } from 'agenda';
import { MongoBackend } from '@agendajs/mongo-backend';
import { config } from '../../shared/config.js';

export const agenda = new Agenda({
  backend: new MongoBackend({ address: config.mongoUri, collection: 'agendaJobs' }),
});

// Job names: dose-reminder, checkin-day1, checkin-day3, checkin-day7, no-reply-retry, waiting-period-end
export async function startScheduler() {
  await agenda.start();
  console.log('Scheduler started');
}
