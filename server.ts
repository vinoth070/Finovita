import 'dotenv/config';
import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createApiApp } from './server/app.ts';

const PORT = Number(process.env['PORT'] || 3000);
const isProduction = process.env['NODE_ENV'] === 'production';

async function bootstrap() {
  const app = createApiApp();

  if (!isProduction) {
    const hmrEnabled = process.env['ENABLE_HMR'] === 'true' && process.env['DISABLE_HMR'] !== 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrEnabled,
        ws: hmrEnabled ? {} : false,
      },
      appType: 'spa',
    });
    // Neutralize any stale browser-cached vite-plugin-pwa dev entry point calls
    app.get('/@vite-plugin-pwa/pwa-entry-point-loaded', (_req, res) => {
      res
        .type('application/javascript')
        .set('Cache-Control', 'no-store, no-cache, must-revalidate')
        .send('export default function registerDevSW() {}\n');
    });
    // Force any previously registered dev Service Worker to update, clear caches, and unregister itself
    app.get(['/sw.js', '/dev-sw.js', '/dev-dist/sw.js'], (_req, res) => {
      res
        .type('application/javascript')
        .set('Cache-Control', 'no-store, no-cache, must-revalidate')
        .send(
          `self.addEventListener('install', () => self.skipWaiting());\n` +
          `self.addEventListener('activate', (event) => {\n` +
          `  event.waitUntil((async () => {\n` +
          `    const keys = await caches.keys();\n` +
          `    await Promise.all(keys.map((k) => caches.delete(k)));\n` +
          `    await self.registration.unregister();\n` +
          `    const clients = await self.clients.matchAll({ type: 'window' });\n` +
          `    for (const c of clients) c.navigate(c.url);\n` +
          `  })());\n` +
          `});\n`
        );
    });
    if (!hmrEnabled) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const result = await vite.transformRequest('/@vite/client');
          if (!result) return next();
          const code = result.code.replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket disabled in this environment */'
          );
          res.type('application/javascript').set('Cache-Control', 'no-cache').send(code);
        } catch (err) {
          next(err);
        }
      });
    }
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FINOVITA server running on http://0.0.0.0:${PORT} (${isProduction ? 'production' : 'development'})`);
  });
}

bootstrap().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
