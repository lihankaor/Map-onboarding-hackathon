import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const api = process.env.MAP_API ?? 'http://localhost:3000';
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': api, '/callbacks': api, '/internal': api } },
  build: { outDir: 'dist', emptyOutDir: true },
});
