import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export function isDbConfigured(): boolean {
  return Boolean(
    process.env['DATABASE_URL'] ||
      (process.env['SQL_HOST'] && process.env['SQL_USER'] && process.env['SQL_DB_NAME'])
  );
}

export const createPool = () => {
  if (!global._postgresPool) {
    // Support AI Studio Cloud SQL (SQL_HOST/SQL_USER/SQL_PASSWORD/SQL_DB_NAME)
    // AND external managed PostgreSQL providers such as Neon/Vercel via DATABASE_URL.
    const databaseUrl = process.env['DATABASE_URL'];
    const isLocalUrl = Boolean(databaseUrl && (databaseUrl.includes('localhost') || databaseUrl.includes('127.0.0.1')));
    const disableSsl = Boolean(databaseUrl && databaseUrl.includes('sslmode=disable'));

    const poolConfig = databaseUrl
      ? {
          connectionString: databaseUrl,
          ssl: isLocalUrl || disableSsl ? false : { rejectUnauthorized: true },
          max: 5, // Conservative for serverless free-tier connection limits
          idleTimeoutMillis: 20000,
          connectionTimeoutMillis: 10000,
        }
      : {
          host: process.env['SQL_HOST'],
          user: process.env['SQL_USER'],
          password: process.env['SQL_PASSWORD'],
          database: process.env['SQL_DB_NAME'],
          max: 10,
          idleTimeoutMillis: 30000,
          connectionTimeoutMillis: 15000,
        };

    global._postgresPool = new Pool(poolConfig);

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

export const pool = createPool();
export const db = drizzle(pool, { schema });
