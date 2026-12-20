import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { sql } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import financeRoutes from './routes/finance.routes.ts';
import lendingRoutes from './routes/lending.routes.ts';
import insightsRoutes from './routes/insights.routes.ts';
import finovitaRoutes from './routes/finovita.routes.ts';

/**
 * Shared, serverless-compatible Express API app for FINOVITA.
 * Mounted by BOTH:
 *  - server.ts (AI Studio / persistent Node runtime with Vite middleware)
 *  - api/index.ts (Vercel Serverless Function entrypoint)
 */
export function createApiApp() {
  const app = express();
  app.set('trust proxy', 1);

  // Correlation Request ID for every request
  app.use((req, res, next) => {
    const incoming = req.header('x-request-id');
    const reqId =
      incoming && /^[A-Za-z0-9_-]{8,64}$/.test(incoming)
        ? incoming
        : `req_${crypto.randomBytes(8).toString('hex')}`;
    res.locals.requestId = reqId;
    res.setHeader('X-Request-Id', reqId);
    next();
  });

  // Security headers (CSP disabled for Vite dev / iframe / Google Fonts compatibility)
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false,
    })
  );

  app.use(
    cors({
      origin: true,
      credentials: false,
      exposedHeaders: ['X-Request-Id'],
    })
  );

  app.use(express.json({ limit: '5mb' }));

  // Never cache financial API responses
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // Genuine health check endpoint verifying PostgreSQL connectivity (no secrets leaked)
  const healthHandler = async (_req: express.Request, res: express.Response) => {
    const started = Date.now();
    let dbOk = false;
    let latencyMs: number | null = null;
    try {
      await db.execute(sql`SELECT 1 AS ok`);
      dbOk = true;
      latencyMs = Date.now() - started;
    } catch (err) {
      console.error('Health check DB ping failed:', err);
    }

    const status = dbOk ? 200 : 503;
    res.status(status).json({
      success: dbOk,
      data: {
        status: dbOk ? 'ok' : 'degraded',
        service: 'FINOVITA',
        version: '3.2.0',
        api: 'online',
        database: dbOk ? 'connected' : 'unavailable',
        databaseLatencyMs: latencyMs,
        timestamp: new Date().toISOString(),
        requestId: res.locals.requestId ?? null,
      },
      ...(!dbOk
        ? {
            error: {
              code: 'DB_UNAVAILABLE',
              message: 'Database connection unavailable. Financial saves cannot currently be confirmed.',
              requestId: res.locals.requestId ?? null,
            },
          }
        : {}),
    });
  };

  app.get('/api/health', healthHandler);
  app.get('/api/v1/health', healthHandler);

  // Rate limiting on financial API routes
  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down and retry.' },
    },
  });

  app.use('/api/v1', apiLimiter);
  app.use('/api/v1', financeRoutes);
  app.use('/api/v1', lendingRoutes);
  app.use('/api/v1', insightsRoutes);
  app.use('/api/v1', finovitaRoutes);

  // Structured JSON 404 for unknown API paths (never returns SPA index.html)
  app.use('/api', (req, res) => {
    console.warn(`API 404: ${req.method} ${req.originalUrl}`);
    res.status(404).json({
      success: false,
      error: {
        code: 'API_ENDPOINT_NOT_FOUND',
        message: `API endpoint not found: ${req.method} ${req.path}`,
        method: req.method,
        path: req.path,
        requestId: res.locals.requestId ?? null,
      },
    });
  });

  // Centralized error handler (never exposes stack traces or credentials)
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('Unhandled API error:', err);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected server error occurred. Please retry.',
        requestId: res.locals?.requestId ?? null,
      },
    });
  });

  return app;
}
