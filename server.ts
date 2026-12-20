import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import financeRoutes from './server/routes/finance.routes.ts';
import lendingRoutes from './server/routes/lending.routes.ts';
import insightsRoutes from './server/routes/insights.routes.ts';
import finovitaRoutes from './server/routes/finovita.routes.ts';

const PORT = Number(process.env['PORT'] || 3000);
const isProduction = process.env['NODE_ENV'] === 'production';

async function bootstrap() {
  const app = express();
  app.set('trust proxy', 1);

  // Correlation Request ID for every request (aids auditability & safe error tracing)
  app.use((req, res, next) => {
    const incoming = req.header('x-request-id');
    const reqId = incoming && /^[A-Za-z0-9_-]{8,64}$/.test(incoming) ? incoming : `req_${crypto.randomBytes(8).toString('hex')}`;
    res.locals.requestId = reqId;
    res.setHeader('X-Request-Id', reqId);
    next();
  });

  // Security headers (CSP disabled for Vite dev / iframe / Google Fonts / WebGL compatibility)
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false,
    })
  );

  // Same-origin / configured origin CORS
  app.use(
    cors({
      origin: true,
      credentials: false,
      exposedHeaders: ['X-Request-Id'],
    })
  );

  app.use(express.json({ limit: '5mb' }));

  // Prevent caching of sensitive authenticated API responses
  app.use('/api/v1', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // Minimal public health check (no internal secrets or DB credentials exposed)
  app.get('/api/v1/health', (_req, res) => {
    res.json({
      success: true,
      data: {
        status: 'ok',
        service: 'FINOVITA',
        version: '3.1.0',
        timestamp: new Date().toISOString(),
      },
    });
  });

  // Rate limiting on financial API routes
  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' },
    },
  });

  app.use('/api/v1', apiLimiter);
  app.use('/api/v1', financeRoutes);
  app.use('/api/v1', lendingRoutes);
  app.use('/api/v1', insightsRoutes);
  app.use('/api/v1', finovitaRoutes);

  // Catch-all for unknown API routes
  app.use('/api/*', (_req, res) => {
    res.status(404).json({
      success: false,
      error: { code: 'NOT_FOUND', message: 'API endpoint not found' },
    });
  });

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Centralized error handler (never leaks stack traces or DB credentials)
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('Unhandled server error:', err);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected server error occurred',
        requestId: res.locals?.requestId ?? null,
      },
    });
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FINOVITA server running on http://0.0.0.0:${PORT} (${isProduction ? 'production' : 'development'})`);
  });
}

bootstrap().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
