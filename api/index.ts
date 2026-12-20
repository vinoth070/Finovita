import type { IncomingMessage, ServerResponse } from 'http';
import { createApiApp } from '../server/app.ts';

// Vercel Serverless Function entrypoint wrapping the single authoritative FINOVITA API app.
// Prevents duplicate backends while ensuring /api/* requests return JSON (never SPA HTML).
let cachedApp: ReturnType<typeof createApiApp> | null = null;

function getApp() {
  if (!cachedApp) {
    cachedApp = createApiApp();
  }
  return cachedApp;
}

export default function handler(req: IncomingMessage & { url?: string; originalUrl?: string }, res: ServerResponse) {
  try {
    // Normalize bare /api/index rewrite targets only if path query parameter was forwarded
    if (req.url && req.url.startsWith('/api/index')) {
      const parsed = new URL(req.url, 'http://localhost');
      const forwardedPath = parsed.searchParams.get('__path');
      if (forwardedPath) {
        parsed.searchParams.delete('__path');
        const qs = parsed.searchParams.toString();
        req.url = `/api/${forwardedPath.replace(/^\/+/, '')}${qs ? `?${qs}` : ''}`;
      }
    }

    const app = getApp();
    return app(req as any, res as any);
  } catch (err) {
    console.error('Vercel API bootstrap error:', err instanceof Error ? err.message : 'unknown');
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        success: false,
        error: {
          code: 'API_BOOTSTRAP_FAILED',
          message: 'API server failed to initialize. Check server environment configuration and runtime logs.',
        },
      })
    );
  }
}
