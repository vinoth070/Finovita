import type { Request, Response } from 'express';
import type { ZodError } from 'zod';
import { classifyDbError } from '../../src/db/index.ts';

export function ok(res: Response, data: unknown, message = 'OK', status = 200) {
  return res.status(status).json({
    success: true,
    data,
    message,
    savedAt: new Date().toISOString(),
    requestId: res.locals?.requestId ?? null,
  });
}

export function fail(
  res: Response,
  code: string,
  message: string,
  status = 400,
  extra?: Record<string, unknown>
) {
  return res.status(status).json({
    success: false,
    error: {
      code,
      message,
      requestId: res.locals?.requestId ?? null,
      ...extra,
    },
  });
}

export function formatZodError(error: ZodError): { message: string; fields: Array<{ field: string; reason: string }> } {
  const fields = error.issues.slice(0, 6).map((issue) => ({
    field: issue.path.join('.') || 'body',
    reason: issue.message,
  }));
  const summary = fields.map((f) => `${f.field}: ${f.reason}`).join('; ');
  return {
    message: summary ? `Please check the entered fields (${summary}).` : 'Please check the highlighted fields.',
    fields,
  };
}

export function failValidation(res: Response, error: ZodError) {
  const formatted = formatZodError(error);
  return fail(res, 'VALIDATION_ERROR', formatted.message, 400, { fields: formatted.fields });
}

export function getIdemKey(req: Request, bodyKey?: unknown): string | undefined {
  const h = req.header('Idempotency-Key') || req.header('x-idempotency-key');
  const raw = (h && h.trim()) || (typeof bodyKey === 'string' && bodyKey.trim()) || '';
  return raw.length >= 6 ? raw.slice(0, 128) : undefined;
}

/**
 * Classifies PostgreSQL / Node network errors safely without leaking SQL queries,
 * connection strings, credentials, or stack traces.
 */
export function handleDbError(res: Response, err: unknown, fallbackMessage: string) {
  const e = err as { code?: string; cause?: { code?: string }; message?: string } | null;
  const pgCode = e?.code || e?.cause?.code || '';
  const reqId = res.locals?.requestId ?? null;

  const classified = classifyDbError(err);
  console.error(
    `[API DB ERROR req=${reqId} pgCode=${pgCode || 'none'} class=${classified.errorCode}]`,
    classified.message
  );

  if (
    classified.errorCode === 'DB_NOT_CONFIGURED' ||
    classified.errorCode === 'DB_UNIX_SOCKET_UNSUPPORTED' ||
    classified.errorCode === 'DB_INVALID_URL' ||
    classified.errorCode === 'DB_AUTH_FAILED' ||
    classified.errorCode === 'DB_SSL_ERROR' ||
    classified.errorCode === 'DB_HOST_UNREACHABLE' ||
    classified.errorCode === 'DB_CONNECTION_REFUSED' ||
    classified.errorCode === 'DB_TIMEOUT' ||
    classified.errorCode === 'DB_POOL_EXHAUSTED' ||
    classified.errorCode === 'DB_NAME_MISSING' ||
    classified.errorCode === 'DB_CONNECTION_TERMINATED'
  ) {
    return fail(
      res,
      classified.errorCode === 'DB_CONNECTION_TERMINATED' || classified.errorCode === 'DB_TIMEOUT'
        ? 'DB_UNAVAILABLE'
        : classified.errorCode,
      `${classified.message} Your changes have not been confirmed as saved.`,
      classified.httpStatus,
      { errorCode: classified.errorCode, hint: classified.hint }
    );
  }

  if (classified.errorCode === 'DB_SCHEMA_MISSING') {
    return fail(
      res,
      'SCHEMA_MISMATCH',
      'Database schema is out of sync with the application. Please contact support before saving.',
      503
    );
  }

  if (pgCode === '23505') {
    return fail(
      res,
      'DUPLICATE_RECORD',
      'This record or operation was already saved. Refresh to see the latest data.',
      409
    );
  }

  if (pgCode === '23503') {
    return fail(
      res,
      'INVALID_REFERENCE',
      'A linked account, category, or customer could not be found. Refresh and try again.',
      400
    );
  }

  if (pgCode === '22P02') {
    return fail(res, 'VALIDATION_ERROR', 'One or more values have an invalid format. Please review your input.', 400);
  }

  if (pgCode === '22003') {
    return fail(res, 'VALIDATION_ERROR', 'One or more numeric amounts exceed the supported range.', 400);
  }

  return fail(res, 'DB_ERROR', fallbackMessage, 500);
}
