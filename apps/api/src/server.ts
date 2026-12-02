import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import { ManualClock, systemClock } from '@map/core';
import { buildApp } from './app.js';
import { startScheduler } from './jobs/index.js';
import { demoTick } from './ui/commands.js';

const port = Number(process.env.PORT ?? 3000);
const clock = process.env.MAP_MANUAL_CLOCK === '1' ? new ManualClock(process.env.MAP_CLOCK_START ?? new Date().toISOString()) : systemClock;
/** Bản trải nghiệm theo mockup; MAP_DEMO=0 để tắt đóng vai, dữ liệu mẫu mở rộng và giả lập hệ thống ngoài. */
const demo = process.env.MAP_DEMO !== '0';
const dbPath = process.env.MAP_DB ?? (demo ? 'data/map-demo.db' : 'data/map.db');
const { app, deps } = buildApp({ dbPath, clock, logger: process.env.MAP_LOG !== '0', config: { demo, simApi: demo } });

// Giao diện MA, MM (apps/web) đã build: phục vụ cùng cổng với API. Đường dẫn khác /api, /callbacks, /internal trả index.html.
const web = fileURLToPath(new URL('../../web/dist', import.meta.url));
if (existsSync(`${web}/index.html`)) {
  await app.register(fastifyStatic, { root: web });
  app.setNotFoundHandler((req, reply) => {
    if (req.method === 'GET' && !/^\/(api|callbacks|internal)\//.test(req.url)) return reply.sendFile('index.html');
    return reply.status(404).send({ error: 'NOT_FOUND', message: 'Không tìm thấy.' });
  });
}

startScheduler(deps);
if (demo) {
  // Nhà cung cấp POS All in One, đối tác loa giả lập tự trả trạng thái
  setInterval(() => { try { demoTick(deps); } catch (e) { app.log.error(e); } }, 2000).unref();
}
app.listen({ port, host: '0.0.0.0' }).then(() => {
  console.log(`\nMAP Smart Onboarding: http://localhost:${port}${existsSync(`${web}/index.html`) ? '' : '  [chưa build giao diện: npm run build:web]'}\n`);
}).catch((e) => {
  app.log.error(e);
  process.exit(1);
});
