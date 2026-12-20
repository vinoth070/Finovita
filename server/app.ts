import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { isDbConfigured, pingDatabase } from '../src/db/index.ts';
import { fail, handleDbError } from './utils/http.ts';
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

  const getRuntimeEnv = () =>
    process.env['VERCEL_ENV'] || process.env['NODE_ENV'] || 'development';

  // Genuine health check endpoint verifying PostgreSQL connectivity (no secrets leaked)
  const healthHandler = async (_req: express.Request, res: express.Response) => {
    const configured = isDbConfigured();
    const ping = await pingDatabase(1);
    const environment = getRuntimeEnv();
    const status = ping.ok ? 200 : 503;

    res.status(status).json({
      success: ping.ok,
      data: {
        status: ping.ok ? 'ok' : 'degraded',
        service: 'FINOVITA',
        version: '3.3.0',
        environment,
        api: 'online',
        databaseConfigured: configured,
        databaseEnvSource: ping.envSource,
        database: ping.ok ? 'connected' : 'unavailable',
        databaseLatencyMs: ping.latencyMs,
        ...(ping.errorCode ? { errorCode: ping.errorCode } : {}),
        timestamp: new Date().toISOString(),
        requestId: res.locals.requestId ?? null,
      },
      ...(!ping.ok
        ? {
            error: {
              code: ping.errorCode || 'DB_UNAVAILABLE',
              message:
                ping.message ||
                'Database connection unavailable. Financial saves cannot currently be confirmed.',
              hint: ping.hint,
              requestId: res.locals.requestId ?? null,
            },
          }
        : {}),
    });
  };

  // Dedicated PostgreSQL connectivity endpoint (safe diagnostics, zero secrets)
  const databaseHealthHandler = async (_req: express.Request, res: express.Response) => {
    const ping = await pingDatabase(1);
    const environment = getRuntimeEnv();
    const status = ping.ok ? 200 : 503;

    if (ping.ok) {
      res.status(200).json({
        status: 'ok',
        success: true,
        database: 'connected',
        environment,
        databaseEnvSource: ping.envSource,
        latencyMs: ping.latencyMs,
        timestamp: new Date().toISOString(),
        requestId: res.locals.requestId ?? null,
      });
      return;
    }

    res.status(status).json({
      status: 'error',
      success: false,
      database: 'unavailable',
      environment,
      databaseEnvSource: ping.envSource,
      latencyMs: ping.latencyMs,
      errorCode: ping.errorCode || 'DB_CONNECTION_FAILED',
      message: ping.message || 'PostgreSQL database is currently unavailable.',
      hint: ping.hint,
      timestamp: new Date().toISOString(),
      requestId: res.locals.requestId ?? null,
    });
  };

  app.get('/api/health', healthHandler);
  app.get('/api/v1/health', healthHandler);
  app.get('/api/health/database', databaseHealthHandler);
  app.get('/api/v1/health/database', databaseHealthHandler);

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
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
      fail(res, 'INVALID_JSON', 'Request body contains invalid JSON.', 400);
      return;
    }
    if (err?.type === 'entity.too.large') {
      fail(res, 'PAYLOAD_TOO_LARGE', 'Upload is too large (max 5 MB). Please use a smaller image.', 413);
      return;
    }
    handleDbError(res, err, 'An unexpected server error occurred. Please retry.');
  });

  return app;
}
