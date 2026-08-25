import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Приложение живёт в webapp/, API-сервер — в src/web/server.ts.
 * В разработке Vite отдаёт фронтенд и проксирует /api на работающий API-сервер,
 * в сборке тот же API-сервер раздаёт webapp/dist.
 */
export default defineConfig({
  root: 'webapp',
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1200,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:4275', changeOrigin: false },
    },
  },
});
