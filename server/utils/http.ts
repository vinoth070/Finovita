import type { Request, Response } from 'express';
import type { ZodError } from 'zod';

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
  const msg = String(e?.message || '');
  const reqId = res.locals?.requestId ?? null;

  console.error(`[API DB ERROR req=${reqId} code=${pgCode || 'none'}]`, e?.message || err);

  if (
    pgCode === '08001' ||
    pgCode === '08006' ||
    pgCode === '08003' ||
    pgCode === '57P01' ||
    pgCode === 'ECONNREFUSED' ||
    pgCode === 'ETIMEDOUT' ||
    pgCode === 'ENOTFOUND' ||
    pgCode === 'EHOSTUNREACH' ||
    /connection terminated|connect ECONNREFUSED|timeout expired|too many clients/i.test(msg)
  ) {
    return fail(
      res,
      'DB_UNAVAILABLE',
      'FINOVITA cannot currently connect to its database. Your changes have not been confirmed as saved.',
      503
    );
  }

  if (pgCode === '42P01' || pgCode === '42703') {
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
