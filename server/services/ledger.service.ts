import crypto from 'crypto';
import { and, eq, lte, ne } from 'drizzle-orm';
import {
  auditLogs,
  dailyBalanceSnapshots,
  idempotencyRecords,
  notifications,
  recordVersions,
  transactionEntries,
  transactions,
} from '../../src/db/schema.ts';
import { addMoney, moneyStr, num, subMoney } from '../utils/money.ts';
import { timeNowInTimezone } from '../utils/dates.ts';

type DbLike = {
  insert: (table: any) => any;
  select: (...args: any[]) => any;
  update?: (table: any) => any;
};

export interface LedgerEntryInput {
  account: string;
  entryType: 'debit' | 'credit';
  amount: number;
}

const SKIP_DIFF_KEYS = new Set(['updatedAt', 'createdAt', 'receiptDataUrl']);

function normalizeForDiff(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

/**
 * Computes exact field-level differences between previous and next record snapshots.
 * Excludes volatile timestamps and large binary data URLs.
 */
export function computeFieldDiff(
  prev: Record<string, unknown> | null,
  next: Record<string, unknown>
): { changedFields: string[]; previousValues: Record<string, unknown> | null; newValues: Record<string, unknown> } {
  const cleanNext: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(next)) {
    if (SKIP_DIFF_KEYS.has(k)) continue;
    cleanNext[k] = v instanceof Date ? v.toISOString() : v;
  }

  if (!prev) {
    return {
      changedFields: Object.keys(cleanNext),
      previousValues: null,
      newValues: cleanNext,
    };
  }

  const changedFields: string[] = [];
  const prevDiff: Record<string, unknown> = {};
  const nextDiff: Record<string, unknown> = {};

  const keys = new Set([...Object.keys(prev), ...Object.keys(cleanNext)]);
  for (const k of keys) {
    if (SKIP_DIFF_KEYS.has(k)) continue;
    const pVal = prev[k];
    const nVal = cleanNext[k];
    if (normalizeForDiff(pVal) !== normalizeForDiff(nVal)) {
      changedFields.push(k);
      prevDiff[k] = pVal instanceof Date ? pVal.toISOString() : pVal ?? null;
      nextDiff[k] = nVal ?? null;
    }
  }

  return {
    changedFields,
    previousValues: prevDiff,
    newValues: nextDiff,
  };
}

/**
 * Append-only record version history writer (runs inside DB transaction).
 */
export async function recordVersionSnapshot(
  tx: DbLike,
  params: {
    userId: number;
    entityType: string;
    entityId: number;
    versionNumber: number;
    actionType: string;
    previousRecord?: Record<string, unknown> | null;
    newRecord: Record<string, unknown>;
    transactionDate?: string | null;
    requestId?: string | null;
    reason?: string | null;
    actorEmail?: string | null;
    relatedTxnId?: number | null;
  }
) {
  const diff = computeFieldDiff(params.previousRecord ?? null, params.newRecord);
  await tx.insert(recordVersions).values({
    userId: params.userId,
    entityType: params.entityType,
    entityId: params.entityId,
    versionNumber: params.versionNumber,
    actionType: params.actionType,
    previousValues: diff.previousValues,
    newValues: diff.newValues,
    changedFields: diff.changedFields,
    transactionDate: params.transactionDate ?? null,
    requestId: params.requestId ?? null,
    reason: params.reason ?? null,
    actorEmail: params.actorEmail ?? null,
    relatedTxnId: params.relatedTxnId ?? null,
  });
  return diff;
}

/**
 * Validates balanced double-entry accounting before inserting ledger entries.
 */
export async function recordLedgerTransaction(
  tx: DbLike,
  params: {
    userId: number;
    txnDate: string;
    txnTime?: string;
    txnType: string;
    direction: 'in' | 'out';
    amount: number;
    category: string;
    counterparty?: string | null;
    description: string;
    paymentMethod?: string;
    reference?: string | null;
    sourceTable?: string | null;
    sourceId?: number | null;
    status?: string;
    isReversal?: boolean;
    reversalOfTxnId?: number | null;
    entries: LedgerEntryInput[];
  }
) {
  if (params.entries.length > 0) {
    const debitSum = params.entries
      .filter((e) => e.entryType === 'debit')
      .reduce((acc, e) => addMoney(acc, e.amount), 0);
    const creditSum = params.entries
      .filter((e) => e.entryType === 'credit')
      .reduce((acc, e) => addMoney(acc, e.amount), 0);
    if (Math.abs(subMoney(debitSum, creditSum)) > 0.01) {
      throw new Error(`Unbalanced ledger posting: debits=${debitSum} credits=${creditSum}`);
    }
  }

  const randomSuffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  const compactDate = params.txnDate.replace(/-/g, '');
  const txnCode = `FV-${compactDate}-${randomSuffix}`;

  const [created] = await tx
    .insert(transactions)
    .values({
      userId: params.userId,
      txnCode,
      txnDate: params.txnDate,
      txnTime: params.txnTime || timeNowInTimezone(),
      txnType: params.txnType,
      direction: params.direction,
      amount: moneyStr(params.amount),
      category: params.category,
      counterparty: params.counterparty ?? null,
      description: params.description,
      paymentMethod: params.paymentMethod ?? 'cash',
      reference: params.reference ?? null,
      sourceTable: params.sourceTable ?? null,
      sourceId: params.sourceId ?? null,
      status: params.status ?? 'completed',
      isReversal: params.isReversal ?? false,
      reversalOfTxnId: params.reversalOfTxnId ?? null,
    })
    .returning();

  if (params.entries.length > 0) {
    await tx.insert(transactionEntries).values(
      params.entries.map((e) => ({
        userId: params.userId,
        transactionId: created.id,
        account: e.account,
        entryType: e.entryType,
        amount: moneyStr(e.amount),
      }))
    );
  }

  return created;
}

export async function recordAuditLog(
  tx: DbLike,
  params: {
    userId: number;
    action: string;
    entityType: string;
    entityId?: number | null;
    summary: string;
    metadata?: Record<string, unknown>;
  }
) {
  await tx.insert(auditLogs).values({
    userId: params.userId,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId ?? null,
    summary: params.summary,
    metadata: params.metadata ?? null,
  });
}

export async function createNotificationSafe(
  tx: DbLike,
  params: {
    userId: number;
    dedupKey?: string;
    type: string;
    title: string;
    message: string;
    titleTa?: string;
    messageTa?: string;
    relatedDate?: string;
  }
) {
  await tx
    .insert(notifications)
    .values({
      userId: params.userId,
      dedupKey: params.dedupKey ?? null,
      type: params.type,
      title: params.title,
      message: params.message,
      titleTa: params.titleTa ?? null,
      messageTa: params.messageTa ?? null,
      relatedDate: params.relatedDate ?? null,
    })
    .onConflictDoNothing();
}

/**
 * Recomputes and stores a reproducible daily balance snapshot for a specific calendar date
 * strictly from the authoritative transactions ledger (excluding transfers and reversed rows).
 */
export async function recomputeDailySnapshot(tx: DbLike, userId: number, snapshotDate: string) {
  const rows = await tx
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        lte(transactions.txnDate, snapshotDate),
        ne(transactions.status, 'reversed')
      )
    );

  let openingBalance = 0;
  let totalIn = 0;
  let totalOut = 0;
  let txnCount = 0;

  for (const r of rows) {
    // Internal account transfers never count as income or expense cash movement
    if (r.txnType === 'transfer') continue;
    const amt = num(r.amount);
    if (r.txnDate < snapshotDate) {
      openingBalance = r.direction === 'in' ? addMoney(openingBalance, amt) : subMoney(openingBalance, amt);
    } else if (r.txnDate === snapshotDate) {
      txnCount += 1;
      if (r.direction === 'in') totalIn = addMoney(totalIn, amt);
      else totalOut = addMoney(totalOut, amt);
    }
  }

  const netMovement = subMoney(totalIn, totalOut);
  const closingBalance = addMoney(openingBalance, netMovement);

  const [saved] = await tx
    .insert(dailyBalanceSnapshots)
    .values({
      userId,
      snapshotDate,
      openingBalance: moneyStr(openingBalance),
      totalIn: moneyStr(totalIn),
      totalOut: moneyStr(totalOut),
      netMovement: moneyStr(netMovement),
      closingBalance: moneyStr(closingBalance),
      txnCount,
      verifiedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [dailyBalanceSnapshots.userId, dailyBalanceSnapshots.snapshotDate],
      set: {
        openingBalance: moneyStr(openingBalance),
        totalIn: moneyStr(totalIn),
        totalOut: moneyStr(totalOut),
        netMovement: moneyStr(netMovement),
        closingBalance: moneyStr(closingBalance),
        txnCount,
        verifiedAt: new Date(),
      },
    })
    .returning();

  return saved;
}

export async function findIdempotencyResponse(userId: number, key: string | undefined, dbRef: DbLike) {
  if (!key || key.length < 6) return null;
  const [existing] = await dbRef
    .select()
    .from(idempotencyRecords)
    .where(and(eq(idempotencyRecords.userId, userId), eq(idempotencyRecords.key, key)))
    .limit(1);
  return existing ?? null;
}

export async function storeIdempotencyResponse(
  tx: DbLike,
  userId: number,
  key: string | undefined,
  endpoint: string,
  status: number,
  body: unknown
) {
  if (!key || key.length < 6) return;
  await tx
    .insert(idempotencyRecords)
    .values({
      userId,
      key,
      endpoint,
      responseStatus: status,
      responseBody: body as Record<string, unknown>,
    })
    .onConflictDoNothing();
}
