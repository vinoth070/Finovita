import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { Pool, type PoolConfig } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
  var _postgresPoolKey: string | undefined;
}

export type DbEnvSource =
  | 'DATABASE_URL'
  | 'POSTGRES_URL'
  | 'DATABASE_URL_POOLED'
  | 'POSTGRES_PRISMA_URL'
  | 'DIRECT_URL'
  | 'POSTGRES_URL_NON_POOLING'
  | 'SQL_HOST'
  | 'none';

export type DbErrorCode =
  | 'DB_NOT_CONFIGURED'
  | 'DB_UNIX_SOCKET_UNSUPPORTED'
  | 'DB_INVALID_URL'
  | 'DB_AUTH_FAILED'
  | 'DB_SSL_ERROR'
  | 'DB_HOST_UNREACHABLE'
  | 'DB_CONNECTION_REFUSED'
  | 'DB_TIMEOUT'
  | 'DB_POOL_EXHAUSTED'
  | 'DB_NAME_MISSING'
  | 'DB_SCHEMA_MISSING'
  | 'DB_CONNECTION_TERMINATED'
  | 'DB_CONNECTION_FAILED';

export interface ClassifiedDbError {
  errorCode: DbErrorCode;
  message: string;
  hint: string;
  transient: boolean;
  httpStatus: number;
}

export interface DbPingResult {
  ok: boolean;
  latencyMs: number | null;
  envSource: DbEnvSource;
  errorCode?: DbErrorCode;
  message?: string;
  hint?: string;
}

const URL_ENV_CANDIDATES: Array<Exclude<DbEnvSource, 'SQL_HOST' | 'none'>> = [
  'DATABASE_URL',
  'POSTGRES_URL',
  'DATABASE_URL_POOLED',
  'POSTGRES_PRISMA_URL',
  'DIRECT_URL',
  'POSTGRES_URL_NON_POOLING',
];

function resolveConnectionSource(): {
  source: DbEnvSource;
  url?: string;
} {
  for (const key of URL_ENV_CANDIDATES) {
    const val = process.env[key]?.trim();
    if (val) {
      return { source: key, url: val };
    }
  }
  if (
    process.env['SQL_HOST']?.trim() &&
    process.env['SQL_USER']?.trim() &&
    process.env['SQL_DB_NAME']?.trim()
  ) {
    return { source: 'SQL_HOST' };
  }
  return { source: 'none' };
}

/**
 * Safe diagnostic label describing WHICH env var key is configured (never its value).
 */
export function getDbEnvSource(): DbEnvSource {
  return resolveConnectionSource().source;
}

export function isDbConfigured(): boolean {
  return resolveConnectionSource().source !== 'none';
}

export function isServerlessRuntime(): boolean {
  return Boolean(
    process.env['VERCEL'] ||
      process.env['VERCEL_ENV'] ||
      process.env['AWS_LAMBDA_FUNCTION_NAME']
  );
}

/**
 * Safely classifies PostgreSQL / TLS / Node networking errors without leaking
 * connection strings, passwords, hostnames, SQL text, or stack traces.
 */
export function classifyDbError(err: unknown): ClassifiedDbError {
  const e = err as {
    code?: string;
    cause?: { code?: string; message?: string };
    message?: string;
  } | null;

  const code = String(e?.code || e?.cause?.code || '').trim();
  const msg = `${e?.message || ''} ${e?.cause?.message || ''}`.trim();

  if (code === 'DB_NOT_CONFIGURED' || /database.*not configured/i.test(msg)) {
    return {
      errorCode: 'DB_NOT_CONFIGURED',
      message: 'Database environment variables are not configured on this deployment.',
      hint: 'Set DATABASE_URL (or POSTGRES_URL) with a TCP/TLS PostgreSQL URI in Vercel Environment Variables and redeploy.',
      transient: false,
      httpStatus: 503,
    };
  }

  if (code === 'DB_UNIX_SOCKET_UNSUPPORTED') {
    return {
      errorCode: 'DB_UNIX_SOCKET_UNSUPPORTED',
      message: 'Vercel serverless functions cannot connect to a Google Cloud SQL Unix socket.',
      hint: 'Replace the Unix socket host with a public TCP/TLS DATABASE_URL (postgresql://USER:PASS@HOST:5432/DB?sslmode=require) in Vercel Environment Variables.',
      transient: false,
      httpStatus: 503,
    };
  }

  if (code === 'DB_INVALID_URL') {
    return {
      errorCode: 'DB_INVALID_URL',
      message: 'DATABASE_URL is not a valid PostgreSQL connection URI.',
      hint: 'Ensure it starts with postgresql:// and that special characters in the password are URL-encoded.',
      transient: false,
      httpStatus: 503,
    };
  }

  if (
    code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    code === 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' ||
    code === 'ERR_TLS_CERT_ALTNAME_INVALID' ||
    code === 'CERT_HAS_EXPIRED' ||
    /self[- ]signed certificate|unable to verify the first certificate|ssl.*handshake|server does not support ssl|tlsv1/i.test(
      msg
    )
  ) {
    return {
      errorCode: 'DB_SSL_ERROR',
      message: 'Secure SSL/TLS handshake with the PostgreSQL database failed.',
      hint: 'For Google Cloud SQL TCP connections, set PG_SSL_CA to the instance server-ca.pem certificate (preferred) or verify sslmode=require. Only use PG_SSL_REJECT_UNAUTHORIZED=false if your provider explicitly requires it.',
      transient: false,
      httpStatus: 503,
    };
  }

  if (
    code === '28P01' ||
    code === '28000' ||
    /password authentication failed|authentication failed|no pg_hba\.conf entry/i.test(msg)
  ) {
    return {
      errorCode: 'DB_AUTH_FAILED',
      message: 'PostgreSQL authentication failed for the configured database credentials.',
      hint: 'Verify the username and password in DATABASE_URL and ensure special characters are URL-encoded.',
      transient: false,
      httpStatus: 503,
    };
  }

  if (code === '3D000' || /database ".*" does not exist/i.test(msg)) {
    return {
      errorCode: 'DB_NAME_MISSING',
      message: 'The configured PostgreSQL database name does not exist.',
      hint: 'Verify the database name at the end of DATABASE_URL.',
      transient: false,
      httpStatus: 503,
    };
  }

  if (code === '42P01' || code === '42703') {
    return {
      errorCode: 'DB_SCHEMA_MISSING',
      message: 'Database schema is out of sync with the application.',
      hint: 'Ensure all additive schema migrations have been applied to the production database.',
      transient: false,
      httpStatus: 503,
    };
  }

  if (
    code === '53300' ||
    /too many clients|max client connections|remaining connection slots|connection pool/i.test(msg)
  ) {
    return {
      errorCode: 'DB_POOL_EXHAUSTED',
      message: 'PostgreSQL connection limit reached. Please retry in a moment.',
      hint: 'Use a pooled connection string (e.g. Neon/Supabase PgBouncer pooler) on serverless deployments.',
      transient: true,
      httpStatus: 503,
    };
  }

  if (
    code === 'ETIMEDOUT' ||
    code === '57014' ||
    /timeout expired|connection timeout|query read timeout|statement timeout/i.test(msg)
  ) {
    return {
      errorCode: 'DB_TIMEOUT',
      message: 'Connection to PostgreSQL timed out.',
      hint: 'The database may be waking from sleep or blocked by firewall/network rules. Retry in a few seconds.',
      transient: true,
      httpStatus: 503,
    };
  }

  if (
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    code === 'EHOSTUNREACH' ||
    code === 'ENETUNREACH'
  ) {
    return {
      errorCode: 'DB_HOST_UNREACHABLE',
      message: 'PostgreSQL host could not be reached from this runtime.',
      hint: 'Check the database hostname in DATABASE_URL and ensure public/serverless access is enabled.',
      transient: code === 'EAI_AGAIN',
      httpStatus: 503,
    };
  }

  if (code === 'ECONNREFUSED') {
    return {
      errorCode: 'DB_CONNECTION_REFUSED',
      message: 'PostgreSQL server refused the connection.',
      hint: 'Verify the database port, host, and that the database instance is running.',
      transient: false,
      httpStatus: 503,
    };
  }

  if (
    code === '08001' ||
    code === '08003' ||
    code === '08006' ||
    code === '57P01' ||
    code === '57P02' ||
    code === '57P03' ||
    /connection terminated|socket hang up|econnreset|closed unexpectedly/i.test(msg)
  ) {
    return {
      errorCode: 'DB_CONNECTION_TERMINATED',
      message: 'PostgreSQL connection was interrupted before the request completed.',
      hint: 'This can happen on serverless cold starts or idle pool resets. Please retry.',
      transient: true,
      httpStatus: 503,
    };
  }

  return {
    errorCode: 'DB_CONNECTION_FAILED',
    message: 'FINOVITA cannot currently connect to its PostgreSQL database.',
    hint: 'Check DATABASE_URL, SSL settings, and hosting runtime logs for details.',
    transient: false,
    httpStatus: 503,
  };
}

function inspectConnectionIssue(): {
  envSource: DbEnvSource;
  url?: string;
  errorCode?: 'DB_NOT_CONFIGURED' | 'DB_UNIX_SOCKET_UNSUPPORTED' | 'DB_INVALID_URL';
} {
  const { source, url } = resolveConnectionSource();
  if (source === 'none') {
    return { envSource: source, errorCode: 'DB_NOT_CONFIGURED' };
  }

  const serverless = isServerlessRuntime();

  if (url) {
    const isPostgresScheme = /^postgres(?:ql)?:\/\//i.test(url);
    const hasUnixHostParam = /[?&]host=%2f|[?&]host=\//i.test(url);
    if (serverless && isPostgresScheme && (hasUnixHostParam || /@\/|\/cloudsql\//i.test(url))) {
      return { envSource: source, url, errorCode: 'DB_UNIX_SOCKET_UNSUPPORTED' };
    }

    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { envSource: source, url, errorCode: 'DB_INVALID_URL' };
    }

    const protocol = parsed.protocol.toLowerCase();
    if (protocol !== 'postgres:' && protocol !== 'postgresql:') {
      return { envSource: source, url, errorCode: 'DB_INVALID_URL' };
    }

    const hostParam = parsed.searchParams.get('host') || '';
    if (serverless && (hostParam.startsWith('/') || !parsed.hostname)) {
      return { envSource: source, url, errorCode: 'DB_UNIX_SOCKET_UNSUPPORTED' };
    }

    return { envSource: source, url };
  }

  if (source === 'SQL_HOST') {
    const sqlHost = (process.env['SQL_HOST'] || '').trim();
    if (serverless && sqlHost.startsWith('/')) {
      return { envSource: source, errorCode: 'DB_UNIX_SOCKET_UNSUPPORTED' };
    }
  }

  return { envSource: source };
}

function buildPoolConfig(): PoolConfig {
  const { envSource: source, url, errorCode } = inspectConnectionIssue();
  const serverless = isServerlessRuntime();
  const maxPool = Math.max(
    1,
    Math.min(20, Number(process.env['PG_POOL_MAX']) || (serverless ? 3 : 10))
  );
  const connectionTimeoutMillis = Math.max(
    3000,
    Math.min(30000, Number(process.env['PG_CONNECT_TIMEOUT_MS']) || (serverless ? 7000 : 10000))
  );
  const queryTimeout = Math.max(
    3000,
    Math.min(60000, Number(process.env['PG_STATEMENT_TIMEOUT_MS']) || (serverless ? 8000 : 15000))
  );

  // If unconfigured or invalid on serverless, avoid throwing at module load time.
  // pingDatabase() and query handlers surface the exact classified error safely.
  if (errorCode) {
    return {
      max: 1,
      connectionTimeoutMillis: 2000,
    };
  }

  if (url) {
    let cleanedUrl = url;
    let isLocalUrl = false;
    let urlSslMode = '';

    try {
      const parsed = new URL(url);
      const host = parsed.hostname.toLowerCase();
      isLocalUrl = host === 'localhost' || host === '127.0.0.1' || host === '::1';
      urlSslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();

      // Remove sslmode from connectionString when we explicitly manage the `ssl` option
      // so pg-connection-string cannot silently override PG_SSL_CA or PG_SSL_REJECT_UNAUTHORIZED.
      if (parsed.searchParams.has('sslmode')) {
        parsed.searchParams.delete('sslmode');
      }
      cleanedUrl = parsed.toString();
    } catch {
      return { max: 1, connectionTimeoutMillis: 2000 };
    }

    const envRejectUnauth = (process.env['PG_SSL_REJECT_UNAUTHORIZED'] || '').trim().toLowerCase();
    const disableSsl =
      urlSslMode === 'disable' || (isLocalUrl && !urlSslMode);
    const sslCaRaw = process.env['PG_SSL_CA']?.trim();

    let ssl: PoolConfig['ssl'] = false;
    if (!disableSsl) {
      if (envRejectUnauth === 'false' || envRejectUnauth === '0' || urlSslMode === 'no-verify') {
        ssl = { rejectUnauthorized: false };
      } else if (sslCaRaw) {
        ssl = {
          rejectUnauthorized: true,
          ca: sslCaRaw.replace(/\\n/g, '\n'),
        };
      } else {
        ssl = { rejectUnauthorized: true };
      }
    }

    return {
      connectionString: cleanedUrl,
      ssl,
      max: maxPool,
      idleTimeoutMillis: serverless ? 10000 : 30000,
      connectionTimeoutMillis,
      // Use client-side query_timeout (not startup statement_timeout) so transaction-mode
      // poolers (PgBouncer, Neon pooler, Supabase port 6543) never reject startup packets.
      query_timeout: queryTimeout,
      keepAlive: true,
      allowExitOnIdle: serverless,
    };
  }

  if (source === 'SQL_HOST') {
    const port = Number(process.env['SQL_PORT']) || 5432;
    return {
      host: process.env['SQL_HOST'],
      port,
      user: process.env['SQL_USER'],
      password: process.env['SQL_PASSWORD'],
      database: process.env['SQL_DB_NAME'],
      max: maxPool,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: Math.max(connectionTimeoutMillis, 12000),
      statement_timeout: queryTimeout,
    };
  }

  return {
    max: 1,
    connectionTimeoutMillis: 2000,
  };
}

function getPoolKey(): string {
  const { source, url } = resolveConnectionSource();
  if (source === 'none') return 'none';
  if (source === 'SQL_HOST') {
    return `SQL_HOST:${process.env['SQL_HOST'] || ''}:${process.env['SQL_DB_NAME'] || ''}`;
  }
  // Safe non-reversible fingerprint key in memory only to detect runtime env swaps
  return `${source}:${url?.length ?? 0}`;
}

export const createPool = (): Pool => {
  const key = getPoolKey();
  if (!global._postgresPool || global._postgresPoolKey !== key) {
    if (global._postgresPool && global._postgresPoolKey !== key) {
      global._postgresPool.end().catch(() => {
        /* ignore stale pool shutdown errors */
      });
    }
    const nextPool = new Pool(buildPoolConfig());
    nextPool.on('error', (err) => {
      const classified = classifyDbError(err);
      console.error(`PostgreSQL idle pool error [${classified.errorCode}]:`, classified.message);
    });
    global._postgresPool = nextPool;
    global._postgresPoolKey = key;
  }
  return global._postgresPool;
};

export const pool = createPool();
export const db = drizzle(pool, { schema });

/**
 * Verifies real PostgreSQL connectivity using `SELECT 1 AS ok`.
 * Retries once on transient cold-start/network errors. Never returns secrets.
 */
export async function pingDatabase(retries = 1): Promise<DbPingResult> {
  const inspection = inspectConnectionIssue();
  const envSource = inspection.envSource;
  if (inspection.errorCode) {
    const classified = classifyDbError({ code: inspection.errorCode });
    return {
      ok: false,
      latencyMs: null,
      envSource,
      errorCode: classified.errorCode,
      message: classified.message,
      hint: classified.hint,
    };
  }

  let lastErr: unknown = null;
  const maxAttempts = Math.max(1, Math.min(2, retries + 1));
  const serverless = isServerlessRuntime();

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const started = Date.now();
    try {
      await db.execute(sql`SELECT 1 AS ok`);
      return {
        ok: true,
        latencyMs: Date.now() - started,
        envSource,
      };
    } catch (err) {
      const elapsed = Date.now() - started;
      lastErr = err;
      const classified = classifyDbError(err);
      // Avoid retrying slow timeouts on serverless so JSON 503 always beats Vercel hard timeout
      const skipRetry = serverless && classified.errorCode === 'DB_TIMEOUT' && elapsed > 3500;
      if (!classified.transient || skipRetry || attempt >= maxAttempts) {
        return {
          ok: false,
          latencyMs: elapsed,
          envSource,
          errorCode: classified.errorCode,
          message: classified.message,
          hint: classified.hint,
        };
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  const classified = classifyDbError(lastErr);
  return {
    ok: false,
    latencyMs: null,
    envSource,
    errorCode: classified.errorCode,
    message: classified.message,
    hint: classified.hint,
  };
}
