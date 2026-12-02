import { ManualClock, systemClock } from '@map/core';
import { buildApp } from './app.js';
import { startScheduler } from './jobs/index.js';

const port = Number(process.env.PORT ?? 3000);
const clock = process.env.MAP_MANUAL_CLOCK === '1' ? new ManualClock(process.env.MAP_CLOCK_START ?? new Date().toISOString()) : systemClock;
const { app, deps } = buildApp({ dbPath: process.env.MAP_DB ?? 'data/map.db', clock, logger: true });
startScheduler(deps);
app.listen({ port, host: '0.0.0.0' }).catch((e) => {
  app.log.error(e);
  process.exit(1);
});
