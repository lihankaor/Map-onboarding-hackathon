import { defineConfig } from 'vite';

/** Giao diện là mã mockup nguyên văn (public/mockup.js, mockup.css) và lớp nối backend (public/bridge.js): không cần biên dịch. */
const api = process.env.MAP_API ?? 'http://localhost:3000';
export default defineConfig({
  server: { port: 5173, proxy: { '/api': api, '/callbacks': api, '/internal': api } },
  build: { outDir: 'dist', emptyOutDir: true },
});
