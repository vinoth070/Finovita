import { Router } from 'express';
import { and, desc, eq, gte, lte, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { classifyDbError, db } from '../../src/db/index.ts';
import {
  accountTransfers,
  auditLogs,
  backupMetadata,
  dailyBalanceSnapshots,
  expenses,
  financialAccounts,
  financialGoals,
  goalContributions,
  incomeRecords,
  recordVersions,
  salaryRecords,
  transactions,
} from '../../src/db/schema.ts';
import { requireAuth, type AuthRequest } from '../../src/middleware/auth.ts';
import { addMoney, moneyStr, num, subMoney } from '../utils/money.ts';
import { todayInTimezone } from '../utils/dates.ts';
import { fail, failValidation, getIdemKey, handleDbError, ok } from '../utils/http.ts';
import {
  findIdempotencyResponse,
  recomputeDailySnapshot,
  recordAuditLog,
  recordLedgerTransaction,
  recordVersionSnapshot,
  storeIdempotencyResponse,
} from '../services/ledger.service.ts';

const router = Router();
router.use(requireAuth);

// --- Financial Accounts ---
const accountSchema = z.object({
  name: z.string().trim().min(1).max(80),
  accountType: z.enum(['cash', 'bank', 'upi', 'savings', 'wallet', 'credit', 'other']).default('bank'),
  institution: z.string().trim().max(80).optional().nullable(),
  accountMask: z.string().trim().max(10).optional().nullable(),
  openingBalance: z.number().default(0),
  currency: z.string().min(1).max(8).default('INR'),
  notes: z.string().max(400).optional().nullable(),
  expectedVersion: z.number().int().positive().optional(),
});

router.get('/accounts', async (req: AuthRequest, res) => {
  try {
    const showArchived = req.query.archived === 'true';
    const rows = await db
      .select()
      .from(financialAccounts)
      .where(and(eq(financialAccounts.userId, req.dbUserId!), eq(financialAccounts.isArchived, showArchived)))
      .orderBy(financialAccounts.name);
    ok(res, rows);
  } catch (err) {
    console.error('GET /accounts failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load financial accounts', 500);
  }
});

router.post('/accounts', async (req: AuthRequest, res) => {
  const parsed = accountSchema.safeParse(req.body);
  if (!parsed.success) return fail(res, 'VALIDATION_ERROR', 'Invalid account details');
  const idemKey = getIdemKey(req);
  try {
    const cached = await findIdempotencyResponse(req.dbUserId!, idemKey, db);
    if (cached) return res.status(cached.responseStatus).json(cached.responseBody);

    const d = parsed.data;
    const reqId = res.locals?.requestId ?? null;
    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(financialAccounts)
        .values({
          userId: req.dbUserId!,
          name: d.name,
          accountType: d.accountType,
          institution: d.institution ?? null,
          accountMask: d.accountMask ? d.accountMask.replace(/\D/g, '').slice(-4) : null,
          openingBalance: moneyStr(d.openingBalance),
          currentBalance: moneyStr(d.openingBalance),
          currency: d.currency,
          notes: d.notes ?? null,
          recordVersion: 1,
          updatedBy: req.user?.email ?? null,
        })
        .returning();

      await recordVersionSnapshot(tx, {
        userId: req.dbUserId!,
        entityType: 'account',
        entityId: row.id,
        versionNumber: 1,
        actionType: 'CREATE',
        newRecord: row as unknown as Record<string, unknown>,
        transactionDate: todayInTimezone(),
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
      });

      await recordAuditLog(tx, {
        userId: req.dbUserId!,
        action: 'CREATE',
        entityType: 'account',
        entityId: row.id,
        summary: `Created account "${row.name}" with opening balance ${row.openingBalance}`,
        metadata: { requestId: reqId },
      });

      // Read-after-write verification
      const [verified] = await tx
        .select()
        .from(financialAccounts)
        .where(and(eq(financialAccounts.id, row.id), eq(financialAccounts.userId, req.dbUserId!)))
        .limit(1);

      const responseBody = {
        success: true,
        data: verified,
        message: 'Account created and verified',
        savedAt: new Date().toISOString(),
        requestId: reqId,
      };
      await storeIdempotencyResponse(tx, req.dbUserId!, idemKey, 'POST /accounts', 201, responseBody);
      return responseBody;
    });

    res.status(201).json(created);
  } catch (err) {
    console.error('POST /accounts failed:', err);
    fail(res, 'DB_ERROR', 'Failed to create account. Data was not confirmed as saved.', 500);
  }
});

router.put('/accounts/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const parsed = accountSchema.partial().safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
    return fail(res, 'VALIDATION_ERROR', 'Invalid account update');
  }
  const d = parsed.data;
  const reqId = res.locals?.requestId ?? null;
  try {
    const result = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(financialAccounts)
        .where(and(eq(financialAccounts.id, id), eq(financialAccounts.userId, req.dbUserId!)))
        .limit(1);
      if (!existing) return { kind: 'not_found' as const };
      if (d.expectedVersion !== undefined && existing.recordVersion !== d.expectedVersion) {
        return { kind: 'conflict' as const, latest: existing };
      }

      const nextVersion = existing.recordVersion + 1;
      const updates: Record<string, any> = {
        updatedAt: new Date(),
        recordVersion: nextVersion,
        updatedBy: req.user?.email ?? null,
      };
      if (d.name !== undefined) updates.name = d.name;
      if (d.accountType !== undefined) updates.accountType = d.accountType;
      if (d.institution !== undefined) updates.institution = d.institution;
      if (d.accountMask !== undefined) updates.accountMask = d.accountMask ? d.accountMask.replace(/\D/g, '').slice(-4) : null;
      if (d.notes !== undefined) updates.notes = d.notes;

      const [updated] = await tx
        .update(financialAccounts)
        .set(updates)
        .where(
          and(
            eq(financialAccounts.id, id),
            eq(financialAccounts.userId, req.dbUserId!),
            eq(financialAccounts.recordVersion, existing.recordVersion)
          )
        )
        .returning();

      if (!updated) return { kind: 'conflict' as const, latest: existing };

      const diff = await recordVersionSnapshot(tx, {
        userId: req.dbUserId!,
        entityType: 'account',
        entityId: id,
        versionNumber: nextVersion,
        actionType: 'UPDATE',
        previousRecord: existing as unknown as Record<string, unknown>,
        newRecord: updated as unknown as Record<string, unknown>,
        transactionDate: todayInTimezone(),
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
      });

      await recordAuditLog(tx, {
        userId: req.dbUserId!,
        action: 'UPDATE',
        entityType: 'account',
        entityId: id,
        summary: `Updated account "${updated.name}" (${diff.changedFields.join(', ')})`,
        metadata: { changedFields: diff.changedFields, requestId: reqId },
      });

      return { kind: 'ok' as const, data: updated };
    });

    if (result.kind === 'not_found') return fail(res, 'NOT_FOUND', 'Account not found', 404);
    if (result.kind === 'conflict') {
      return fail(res, 'VERSION_CONFLICT', 'This account was updated elsewhere. Review the latest version before saving.', 409, {
        latestRecord: result.latest,
      });
    }
    ok(res, result.data, 'Account updated');
  } catch (err) {
    console.error('PUT /accounts/:id failed:', err);
    fail(res, 'DB_ERROR', 'Failed to update account', 500);
  }
});

router.delete('/accounts/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid ID');
  try {
    const reqId = res.locals?.requestId ?? null;
    const archived = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(financialAccounts)
        .where(and(eq(financialAccounts.id, id), eq(financialAccounts.userId, req.dbUserId!)))
        .limit(1);
      if (!existing) return null;
      const [row] = await tx
        .update(financialAccounts)
        .set({ isArchived: true, recordVersion: existing.recordVersion + 1, updatedAt: new Date(), updatedBy: req.user?.email ?? null })
        .where(and(eq(financialAccounts.id, id), eq(financialAccounts.userId, req.dbUserId!)))
        .returning();
      await recordVersionSnapshot(tx, {
        userId: req.dbUserId!,
        entityType: 'account',
        entityId: id,
        versionNumber: row.recordVersion,
        actionType: 'ARCHIVE',
        previousRecord: existing as unknown as Record<string, unknown>,
        newRecord: row as unknown as Record<string, unknown>,
        transactionDate: todayInTimezone(),
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
      });
      await recordAuditLog(tx, {
        userId: req.dbUserId!,
        action: 'ARCHIVE',
        entityType: 'account',
        entityId: id,
        summary: `Archived account "${row.name}"`,
      });
      return row;
    });
    if (!archived) return fail(res, 'NOT_FOUND', 'Account not found', 404);
    ok(res, archived, 'Account archived');
  } catch (err) {
    console.error('DELETE /accounts/:id failed:', err);
    fail(res, 'DB_ERROR', 'Failed to archive account', 500);
  }
});

// --- Reconcile account balance from opening + linked records + transfers ---
router.post('/accounts/:id/reconcile', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid account ID');
  try {
    const userId = req.dbUserId!;
    const [acct] = await db
      .select()
      .from(financialAccounts)
      .where(and(eq(financialAccounts.id, id), eq(financialAccounts.userId, userId)))
      .limit(1);
    if (!acct) return fail(res, 'NOT_FOUND', 'Account not found', 404);

    const [expRows, incRows, salRows, xferOut, xferIn] = await Promise.all([
      db.select({ amount: expenses.amount }).from(expenses).where(and(eq(expenses.userId, userId), eq(expenses.accountId, id), eq(expenses.isArchived, false))),
      db.select({ amount: incomeRecords.amount, status: incomeRecords.status }).from(incomeRecords).where(and(eq(incomeRecords.userId, userId), eq(incomeRecords.accountId, id), eq(incomeRecords.isArchived, false))),
      db.select({ netSalary: salaryRecords.netSalary, status: salaryRecords.status }).from(salaryRecords).where(and(eq(salaryRecords.userId, userId), eq(salaryRecords.accountId, id), eq(salaryRecords.isArchived, false))),
      db.select({ amount: accountTransfers.amount }).from(accountTransfers).where(and(eq(accountTransfers.userId, userId), eq(accountTransfers.fromAccountId, id), eq(accountTransfers.isReversed, false))),
      db.select({ amount: accountTransfers.amount }).from(accountTransfers).where(and(eq(accountTransfers.userId, userId), eq(accountTransfers.toAccountId, id), eq(accountTransfers.isReversed, false))),
    ]);

    const expSum = expRows.reduce((a, r) => addMoney(a, num(r.amount)), 0);
    const incSum = incRows.filter((r) => r.status === 'received').reduce((a, r) => addMoney(a, num(r.amount)), 0);
    const salSum = salRows.filter((r) => r.status === 'paid').reduce((a, r) => addMoney(a, num(r.netSalary)), 0);
    const outSum = xferOut.reduce((a, r) => addMoney(a, num(r.amount)), 0);
    const inSum = xferIn.reduce((a, r) => addMoney(a, num(r.amount)), 0);

    const computed = subMoney(addMoney(addMoney(num(acct.openingBalance), incSum), inSum), addMoney(addMoney(expSum, salSum), outSum));

    const [updated] = await db
      .update(financialAccounts)
      .set({ currentBalance: moneyStr(computed), updatedAt: new Date() })
      .where(and(eq(financialAccounts.id, id), eq(financialAccounts.userId, userId)))
      .returning();

    ok(res, {
      account: updated,
      reconciliation: {
        openingBalance: num(acct.openingBalance),
        linkedIncome: incSum,
        linkedExpenses: expSum,
        linkedSalary: salSum,
        transfersIn: inSum,
        transfersOut: outSum,
        reconciledBalance: computed,
      },
    }, 'Account balance reconciled');
  } catch (err) {
    console.error('POST /accounts/:id/reconcile failed:', err);
    fail(res, 'DB_ERROR', 'Failed to reconcile account balance', 500);
  }
});

// --- Account Transfers (NEVER counted as Income or Expense!) ---
const transferSchema = z.object({
  fromAccountId: z.number().int().positive(),
  toAccountId: z.number().int().positive(),
  amount: z.number().positive(),
  transferDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reference: z.string().max(100).optional().nullable(),
  notes: z.string().max(400).optional().nullable(),
});

router.get('/transfers', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const [rows, accts] = await Promise.all([
      db.select().from(accountTransfers).where(eq(accountTransfers.userId, userId)).orderBy(desc(accountTransfers.transferDate), desc(accountTransfers.id)),
      db.select({ id: financialAccounts.id, name: financialAccounts.name }).from(financialAccounts).where(eq(financialAccounts.userId, userId)),
    ]);
    const nameMap = new Map(accts.map((a) => [a.id, a.name]));
    ok(res, rows.map((r) => ({
      ...r,
      fromAccountName: nameMap.get(r.fromAccountId) ?? 'Account',
      toAccountName: nameMap.get(r.toAccountId) ?? 'Account',
    })));
  } catch (err) {
    console.error('GET /transfers failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load transfers', 500);
  }
});

router.post('/transfers', async (req: AuthRequest, res) => {
  const parsed = transferSchema.safeParse(req.body);
  if (!parsed.success) return fail(res, 'VALIDATION_ERROR', 'Invalid transfer details');
  const d = parsed.data;
  if (d.fromAccountId === d.toAccountId) {
    return fail(res, 'VALIDATION_ERROR', 'Source and destination accounts must be different');
  }
  const idemKey = getIdemKey(req);
  const reqId = res.locals?.requestId ?? null;
  try {
    const cached = await findIdempotencyResponse(req.dbUserId!, idemKey, db);
    if (cached) return res.status(cached.responseStatus).json(cached.responseBody);

    const out = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [fromAcct] = await tx
        .select()
        .from(financialAccounts)
        .where(and(eq(financialAccounts.id, d.fromAccountId), eq(financialAccounts.userId, userId), eq(financialAccounts.isArchived, false)))
        .limit(1);
      const [toAcct] = await tx
        .select()
        .from(financialAccounts)
        .where(and(eq(financialAccounts.id, d.toAccountId), eq(financialAccounts.userId, userId), eq(financialAccounts.isArchived, false)))
        .limit(1);
      if (!fromAcct || !toAcct) throw new Error('ACCOUNT_NOT_FOUND');

      // Double-entry ledger posting marked as txnType: 'transfer' (never counted as income/expense)
      const ledgerTxn = await recordLedgerTransaction(tx, {
        userId,
        txnDate: d.transferDate,
        txnType: 'transfer',
        direction: 'out',
        amount: d.amount,
        category: 'Internal Transfer',
        counterparty: `${fromAcct.name} → ${toAcct.name}`,
        description: `Transfer from ${fromAcct.name} to ${toAcct.name}${d.notes ? ` — ${d.notes}` : ''}`,
        paymentMethod: 'bank_transfer',
        reference: d.reference ?? null,
        sourceTable: 'account_transfers',
        entries: [
          { account: `acct:${toAcct.id}`, entryType: 'debit', amount: d.amount },
          { account: `acct:${fromAcct.id}`, entryType: 'credit', amount: d.amount },
        ],
      });

      const [transfer] = await tx
        .insert(accountTransfers)
        .values({
          userId,
          fromAccountId: fromAcct.id,
          toAccountId: toAcct.id,
          amount: moneyStr(d.amount),
          transferDate: d.transferDate,
          reference: d.reference ?? null,
          notes: d.notes ?? null,
          ledgerTxnId: ledgerTxn.id,
          idempotencyKey: idemKey ?? null,
        })
        .returning();

      await tx
        .update(financialAccounts)
        .set({
          currentBalance: moneyStr(subMoney(num(fromAcct.currentBalance), d.amount)),
          recordVersion: fromAcct.recordVersion + 1,
          updatedAt: new Date(),
        })
        .where(eq(financialAccounts.id, fromAcct.id));

      await tx
        .update(financialAccounts)
        .set({
          currentBalance: moneyStr(addMoney(num(toAcct.currentBalance), d.amount)),
          recordVersion: toAcct.recordVersion + 1,
          updatedAt: new Date(),
        })
        .where(eq(financialAccounts.id, toAcct.id));

      await recordVersionSnapshot(tx, {
        userId,
        entityType: 'transfer',
        entityId: transfer.id,
        versionNumber: 1,
        actionType: 'TRANSFER',
        newRecord: transfer as unknown as Record<string, unknown>,
        transactionDate: d.transferDate,
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
        relatedTxnId: ledgerTxn.id,
      });

      await recordAuditLog(tx, {
        userId,
        action: 'TRANSFER',
        entityType: 'transfer',
        entityId: transfer.id,
        summary: `Transferred ${moneyStr(d.amount)} from ${fromAcct.name} to ${toAcct.name}`,
        metadata: { ledgerTxnId: ledgerTxn.id, requestId: reqId },
      });

      const responseBody = {
        success: true,
        data: transfer,
        message: 'Transfer recorded and verified',
        savedAt: new Date().toISOString(),
        requestId: reqId,
      };
      await storeIdempotencyResponse(tx, userId, idemKey, 'POST /transfers', 201, responseBody);
      return responseBody;
    });

    res.status(201).json(out);
  } catch (err: any) {
    if (err?.message === 'ACCOUNT_NOT_FOUND') return fail(res, 'NOT_FOUND', 'One or both accounts were not found', 404);
    console.error('POST /transfers failed:', err);
    fail(res, 'DB_ERROR', 'Transfer failed. Balances were not changed.', 500);
  }
});

router.post('/transfers/:id/reverse', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid transfer ID');
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : 'User reversal';
  const reqId = res.locals?.requestId ?? null;
  try {
    const out = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [existing] = await tx
        .select()
        .from(accountTransfers)
        .where(and(eq(accountTransfers.id, id), eq(accountTransfers.userId, userId)))
        .limit(1);
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.isReversed) throw new Error('ALREADY_REVERSED');

      const [fromAcct] = await tx.select().from(financialAccounts).where(and(eq(financialAccounts.id, existing.fromAccountId), eq(financialAccounts.userId, userId))).limit(1);
      const [toAcct] = await tx.select().from(financialAccounts).where(and(eq(financialAccounts.id, existing.toAccountId), eq(financialAccounts.userId, userId))).limit(1);

      const amt = num(existing.amount);
      if (fromAcct) {
        await tx.update(financialAccounts).set({ currentBalance: moneyStr(addMoney(num(fromAcct.currentBalance), amt)), updatedAt: new Date() }).where(eq(financialAccounts.id, fromAcct.id));
      }
      if (toAcct) {
        await tx.update(financialAccounts).set({ currentBalance: moneyStr(subMoney(num(toAcct.currentBalance), amt)), updatedAt: new Date() }).where(eq(financialAccounts.id, toAcct.id));
      }

      const [updated] = await tx
        .update(accountTransfers)
        .set({ isReversed: true })
        .where(eq(accountTransfers.id, id))
        .returning();

      if (existing.ledgerTxnId) {
        await tx.update(transactions).set({ status: 'reversed', updatedAt: new Date() }).where(eq(transactions.id, existing.ledgerTxnId));
      }

      const revTxn = await recordLedgerTransaction(tx, {
        userId,
        txnDate: todayInTimezone(),
        txnType: 'reversal',
        direction: 'in',
        amount: amt,
        category: 'Transfer Reversal',
        description: `Reversal of transfer #${id}: ${reason}`,
        isReversal: true,
        reversalOfTxnId: existing.ledgerTxnId,
        sourceTable: 'account_transfers',
        sourceId: id,
        entries: [
          { account: `acct:${existing.fromAccountId}`, entryType: 'debit', amount: amt },
          { account: `acct:${existing.toAccountId}`, entryType: 'credit', amount: amt },
        ],
      });

      await recordVersionSnapshot(tx, {
        userId,
        entityType: 'transfer',
        entityId: id,
        versionNumber: 2,
        actionType: 'REVERSE',
        previousRecord: existing as unknown as Record<string, unknown>,
        newRecord: updated as unknown as Record<string, unknown>,
        transactionDate: existing.transferDate,
        reason,
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
        relatedTxnId: revTxn.id,
      });

      await recordAuditLog(tx, {
        userId,
        action: 'REVERSE',
        entityType: 'transfer',
        entityId: id,
        summary: `Reversed transfer #${id} (${reason})`,
      });

      return updated;
    });
    ok(res, out, 'Transfer reversed with full audit history');
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return fail(res, 'NOT_FOUND', 'Transfer not found', 404);
    if (err?.message === 'ALREADY_REVERSED') return fail(res, 'ALREADY_REVERSED', 'Transfer was already reversed', 409);
    console.error('POST /transfers/:id/reverse failed:', err);
    fail(res, 'DB_ERROR', 'Failed to reverse transfer', 500);
  }
});

// --- Financial Goals ---
const goalSchema = z.object({
  title: z.string().trim().min(1).max(100),
  category: z.enum(['savings', 'emergency', 'investment', 'debt_payoff', 'purchase', 'education', 'other']).default('savings'),
  targetAmount: z.number().positive(),
  currentAmount: z.number().nonnegative().default(0),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  notes: z.string().max(400).optional().nullable(),
  expectedVersion: z.number().int().positive().optional(),
});

router.get('/goals', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const [goals, contribs] = await Promise.all([
      db.select().from(financialGoals).where(and(eq(financialGoals.userId, userId), eq(financialGoals.isArchived, false))).orderBy(desc(financialGoals.id)),
      db.select().from(goalContributions).where(eq(goalContributions.userId, userId)).orderBy(desc(goalContributions.contributionDate), desc(goalContributions.id)),
    ]);
    ok(res, goals.map((g) => ({
      ...g,
      progressPercent: num(g.targetAmount) > 0 ? Math.min(100, Math.round((num(g.currentAmount) / num(g.targetAmount)) * 1000) / 10) : 0,
      remainingAmount: Math.max(0, subMoney(num(g.targetAmount), num(g.currentAmount))),
      contributions: contribs.filter((c) => c.goalId === g.id).slice(0, 10),
    })));
  } catch (err) {
    console.error('GET /goals failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load financial goals', 500);
  }
});

router.post('/goals', async (req: AuthRequest, res) => {
  const parsed = goalSchema.safeParse(req.body);
  if (!parsed.success) return failValidation(res, parsed.error);
  const d = parsed.data;
  const idemKey = getIdemKey(req);
  const reqId = res.locals?.requestId ?? null;
  try {
    const cached = await findIdempotencyResponse(req.dbUserId!, idemKey, db);
    if (cached) return res.status(cached.responseStatus).json(cached.responseBody);

    const responseBody = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(financialGoals)
        .values({
          userId: req.dbUserId!,
          title: d.title,
          category: d.category,
          targetAmount: moneyStr(d.targetAmount),
          currentAmount: moneyStr(d.currentAmount),
          targetDate: d.targetDate ?? null,
          status: d.currentAmount >= d.targetAmount ? 'completed' : 'active',
          notes: d.notes ?? null,
          recordVersion: 1,
          updatedBy: req.user?.email ?? null,
        })
        .returning();

      await recordVersionSnapshot(tx, {
        userId: req.dbUserId!,
        entityType: 'goal',
        entityId: row.id,
        versionNumber: 1,
        actionType: 'CREATE',
        newRecord: row as unknown as Record<string, unknown>,
        transactionDate: todayInTimezone(),
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
      });

      await recordAuditLog(tx, {
        userId: req.dbUserId!,
        action: 'CREATE',
        entityType: 'goal',
        entityId: row.id,
        summary: `Created goal "${row.title}" target ${row.targetAmount}`,
        metadata: { requestId: reqId },
      });

      const resp = {
        success: true,
        data: row,
        message: 'Financial goal created and verified',
        savedAt: new Date().toISOString(),
        requestId: reqId,
      };
      await storeIdempotencyResponse(tx, req.dbUserId!, idemKey, 'POST /goals', 201, resp);
      return resp;
    });
    res.status(201).json(responseBody);
  } catch (err) {
    handleDbError(res, err, 'Failed to create financial goal');
  }
});

const contribSchema = z.object({
  amount: z.number().positive(),
  contributionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  accountId: z.number().int().positive().optional().nullable(),
  notes: z.string().max(300).optional().nullable(),
});

router.post('/goals/:id/contribute', async (req: AuthRequest, res) => {
  const goalId = Number(req.params.id);
  const parsed = contribSchema.safeParse(req.body);
  if (!Number.isInteger(goalId) || goalId <= 0 || !parsed.success) {
    return fail(res, 'VALIDATION_ERROR', 'Invalid contribution details');
  }
  const d = parsed.data;
  const idemKey = getIdemKey(req);
  const reqId = res.locals?.requestId ?? null;
  try {
    const cached = await findIdempotencyResponse(req.dbUserId!, idemKey, db);
    if (cached) return res.status(cached.responseStatus).json(cached.responseBody);

    const out = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [goal] = await tx
        .select()
        .from(financialGoals)
        .where(and(eq(financialGoals.id, goalId), eq(financialGoals.userId, userId)))
        .limit(1);
      if (!goal) throw new Error('NOT_FOUND');

      if (d.accountId) {
        const [acct] = await tx
          .select()
          .from(financialAccounts)
          .where(and(eq(financialAccounts.id, d.accountId), eq(financialAccounts.userId, userId)))
          .limit(1);
        if (!acct) throw new Error('ACCOUNT_NOT_FOUND');
        await tx
          .update(financialAccounts)
          .set({ currentBalance: moneyStr(subMoney(num(acct.currentBalance), d.amount)), updatedAt: new Date() })
          .where(and(eq(financialAccounts.id, acct.id), eq(financialAccounts.userId, userId)));
      }

      const [contrib] = await tx
        .insert(goalContributions)
        .values({
          userId,
          goalId,
          accountId: d.accountId ?? null,
          amount: moneyStr(d.amount),
          contributionDate: d.contributionDate,
          notes: d.notes ?? null,
          idempotencyKey: idemKey ?? null,
        })
        .returning();

      const nextAmt = addMoney(num(goal.currentAmount), d.amount);
      const nextStatus = nextAmt >= num(goal.targetAmount) ? 'completed' : 'active';
      const [updatedGoal] = await tx
        .update(financialGoals)
        .set({
          currentAmount: moneyStr(nextAmt),
          status: nextStatus,
          recordVersion: goal.recordVersion + 1,
          updatedAt: new Date(),
          updatedBy: req.user?.email ?? null,
        })
        .where(and(eq(financialGoals.id, goalId), eq(financialGoals.userId, userId)))
        .returning();

      await recordVersionSnapshot(tx, {
        userId,
        entityType: 'goal',
        entityId: goalId,
        versionNumber: updatedGoal.recordVersion,
        actionType: 'UPDATE',
        previousRecord: goal as unknown as Record<string, unknown>,
        newRecord: updatedGoal as unknown as Record<string, unknown>,
        transactionDate: d.contributionDate,
        reason: `Contribution of ${moneyStr(d.amount)}`,
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
      });

      await recordAuditLog(tx, {
        userId,
        action: 'UPDATE',
        entityType: 'goal',
        entityId: goalId,
        summary: `Added contribution of ${moneyStr(d.amount)} to goal "${goal.title}"`,
        metadata: { requestId: reqId, contributionId: contrib.id },
      });

      const responseBody = {
        success: true,
        data: { goal: updatedGoal, contribution: contrib },
        message: 'Contribution saved and verified',
        savedAt: new Date().toISOString(),
        requestId: reqId,
      };
      await storeIdempotencyResponse(tx, userId, idemKey, `POST /goals/${goalId}/contribute`, 201, responseBody);
      return responseBody;
    });
    res.status(201).json(out);
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return fail(res, 'NOT_FOUND', 'Goal not found', 404);
    if (err?.message === 'ACCOUNT_NOT_FOUND') return fail(res, 'NOT_FOUND', 'Selected funding account not found', 404);
    handleDbError(res, err, 'Failed to record contribution');
  }
});

router.delete('/goals/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid ID');
  const reqId = res.locals?.requestId ?? null;
  try {
    const archived = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [existing] = await tx
        .select()
        .from(financialGoals)
        .where(and(eq(financialGoals.id, id), eq(financialGoals.userId, userId)))
        .limit(1);
      if (!existing) return null;

      const [row] = await tx
        .update(financialGoals)
        .set({ isArchived: true, recordVersion: existing.recordVersion + 1, updatedAt: new Date(), updatedBy: req.user?.email ?? null })
        .where(and(eq(financialGoals.id, id), eq(financialGoals.userId, userId)))
        .returning();

      await recordAuditLog(tx, {
        userId,
        action: 'ARCHIVE',
        entityType: 'goal',
        entityId: id,
        summary: `Archived goal "${existing.title}"`,
        metadata: { requestId: reqId },
      });
      return row;
    });
    if (!archived) return fail(res, 'NOT_FOUND', 'Goal not found', 404);
    ok(res, { id }, 'Goal archived');
  } catch (err) {
    handleDbError(res, err, 'Failed to archive goal');
  }
});

// --- Field-Level Record Version History Viewer ---
router.get('/history/:entityType/:entityId', async (req: AuthRequest, res) => {
  const entityType = String(req.params.entityType || '').toLowerCase();
  const entityId = Number(req.params.entityId);
  if (!Number.isInteger(entityId) || entityId <= 0 || !/^[a-z_]{2,32}$/.test(entityType)) {
    return fail(res, 'VALIDATION_ERROR', 'Invalid history lookup');
  }
  try {
    const versions = await db
      .select()
      .from(recordVersions)
      .where(
        and(
          eq(recordVersions.userId, req.dbUserId!),
          eq(recordVersions.entityType, entityType),
          eq(recordVersions.entityId, entityId)
        )
      )
      .orderBy(desc(recordVersions.versionNumber), desc(recordVersions.id));
    ok(res, versions);
  } catch (err) {
    console.error('GET /history failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load record history', 500);
  }
});

// --- Dedicated Historical Date-Wise Dossier ---
router.get('/date-history/:date', async (req: AuthRequest, res) => {
  const date = String(req.params.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return fail(res, 'VALIDATION_ERROR', 'Date must be YYYY-MM-DD');
  }
  try {
    const userId = req.dbUserId!;
    // UTC window corresponding to the chosen IST calendar date (+05:30)
    const startUtc = new Date(`${date}T00:00:00+05:30`);
    const endUtc = new Date(`${date}T23:59:59.999+05:30`);

    const [dayTxns, dayVersionEvents, dayAuditEvents, snapshot] = await Promise.all([
      db.select().from(transactions).where(and(eq(transactions.userId, userId), eq(transactions.txnDate, date))).orderBy(desc(transactions.id)),
      db.select().from(recordVersions).where(and(eq(recordVersions.userId, userId), gte(recordVersions.createdAt, startUtc), lte(recordVersions.createdAt, endUtc))).orderBy(desc(recordVersions.createdAt)),
      db.select().from(auditLogs).where(and(eq(auditLogs.userId, userId), gte(auditLogs.createdAt, startUtc), lte(auditLogs.createdAt, endUtc))).orderBy(desc(auditLogs.createdAt)),
      recomputeDailySnapshot(db, userId, date),
    ]);

    const activeTxns = dayTxns.filter((t) => t.status !== 'reversed' && t.txnType !== 'transfer');
    const summary = {
      date,
      income: activeTxns.filter((t) => ['income', 'revenue', 'interest_received'].includes(t.txnType)).reduce((a, t) => addMoney(a, num(t.amount)), 0),
      expenses: activeTxns.filter((t) => ['expense', 'salary', 'interest_paid'].includes(t.txnType)).reduce((a, t) => addMoney(a, num(t.amount)), 0),
      lendingActivity: activeTxns.filter((t) => ['lending_disbursement', 'loan_repayment', 'borrowing_received', 'borrowing_repayment'].includes(t.txnType)).reduce((a, t) => addMoney(a, num(t.amount)), 0),
      transfers: dayTxns.filter((t) => t.txnType === 'transfer').reduce((a, t) => addMoney(a, num(t.amount)), 0),
      totalIn: num(snapshot.totalIn),
      totalOut: num(snapshot.totalOut),
      netMovement: num(snapshot.netMovement),
      openingBalance: num(snapshot.openingBalance),
      closingBalance: num(snapshot.closingBalance),
      txnCount: dayTxns.length,
      createdOnThisDate: dayVersionEvents.filter((v) => v.actionType === 'CREATE').length,
      modifiedOnThisDate: dayVersionEvents.filter((v) => v.actionType === 'UPDATE').length,
      reversedOrArchivedOnThisDate: dayVersionEvents.filter((v) => ['REVERSE', 'ARCHIVE'].includes(v.actionType)).length,
    };

    ok(res, {
      date,
      summary,
      snapshot,
      transactions: dayTxns,
      versionEvents: dayVersionEvents,
      auditEvents: dayAuditEvents,
    });
  } catch (err) {
    console.error('GET /date-history failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load date history', 500);
  }
});

router.post('/snapshots/reconcile', async (req: AuthRequest, res) => {
  const date = typeof req.body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date)
    ? req.body.date
    : todayInTimezone();
  try {
    const snap = await recomputeDailySnapshot(db, req.dbUserId!, date);
    ok(res, snap, 'Daily balance snapshot verified from ledger');
  } catch (err) {
    console.error('POST /snapshots/reconcile failed:', err);
    fail(res, 'DB_ERROR', 'Failed to reconcile daily snapshot', 500);
  }
});

// Server-side host-only admin check (never hardcoded in frontend authorization)
function isHostAdmin(req: AuthRequest): boolean {
  const hostEmail = (process.env.HOST_ADMIN_EMAIL || '').trim().toLowerCase();
  const userEmail = (req.user?.email || '').trim().toLowerCase();
  return Boolean(hostEmail && userEmail && userEmail === hostEmail);
}

// --- Safe System Health & Integrity Monitor ---
router.get('/system-health', async (req: AuthRequest, res) => {
  const started = Date.now();
  try {
    const userId = req.dbUserId!;
    const host = isHostAdmin(req);
    const ping = await db.execute(sql`SELECT 1 AS ok, (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public') AS table_count`);
    const latencyMs = Date.now() - started;
    const tableCount = Number((ping.rows?.[0] as any)?.table_count ?? 0);

    const [lastTxn, lastAudit, lastBackup, txnCountRow, versionCountRow, failedAuditRow] = await Promise.all([
      db.select({ createdAt: transactions.createdAt, updatedAt: transactions.updatedAt }).from(transactions).where(eq(transactions.userId, userId)).orderBy(desc(transactions.updatedAt)).limit(1),
      db.select({ createdAt: auditLogs.createdAt }).from(auditLogs).where(eq(auditLogs.userId, userId)).orderBy(desc(auditLogs.createdAt)).limit(1),
      db.select({ id: backupMetadata.id, backupCode: backupMetadata.backupCode, status: backupMetadata.status, recordCount: backupMetadata.recordCount, createdAt: backupMetadata.createdAt }).from(backupMetadata).where(eq(backupMetadata.userId, userId)).orderBy(desc(backupMetadata.createdAt)).limit(1),
      db.select({ count: sql<number>`count(*)::int` }).from(transactions).where(eq(transactions.userId, userId)),
      db.select({ count: sql<number>`count(*)::int` }).from(recordVersions).where(eq(recordVersions.userId, userId)),
      db.select({ count: sql<number>`count(*)::int` }).from(auditLogs).where(and(eq(auditLogs.userId, userId), ne(auditLogs.action, 'ERROR'))),
    ]);

    const latestBackup = lastBackup[0] ?? null;
    let backupMessage = 'Backup not configured. Create a verified snapshot in Data & Backup.';
    let backupState: 'missing' | 'untested_restore' | 'verified' = 'missing';
    if (latestBackup) {
      if (latestBackup.status === 'restored') {
        backupState = 'verified';
        backupMessage = 'Backup exists and restoration was tested.';
      } else {
        backupState = 'untested_restore';
        backupMessage = 'Backup exists with SHA-256 checksum, but restoration has not been verified in a separate test database.';
      }
    }

    ok(res, {
      backendStatus: 'online',
      databaseStatus: 'connected',
      databaseLatencyMs: latencyMs,
      ...(host ? { schemaTableCount: tableCount, schemaVersion: 'finovita-v3.3-additive' } : {}),
      appVersion: '3.3.0',
      lastSuccessfulSaveAt: lastTxn[0]?.updatedAt ?? lastAudit[0]?.createdAt ?? null,
      lastAuditEventAt: lastAudit[0]?.createdAt ?? null,
      totalTransactions: txnCountRow[0]?.count ?? 0,
      totalVersionRecords: versionCountRow[0]?.count ?? 0,
      totalAuditRecords: failedAuditRow[0]?.count ?? 0,
      backupState,
      backupMessage,
      lastBackup: latestBackup,
    });
  } catch (err) {
    const classified = classifyDbError(err);
    console.error(`GET /system-health failed [${classified.errorCode}]:`, classified.message);
    res.status(classified.httpStatus).json({
      success: false,
      error: {
        code: classified.errorCode,
        message: `${classified.message} New financial changes cannot currently be confirmed as saved.`,
        hint: classified.hint,
        requestId: res.locals?.requestId ?? null,
      },
      data: {
        backendStatus: 'online',
        databaseStatus: 'unavailable',
        errorCode: classified.errorCode,
        hint: classified.hint,
      },
    });
  }
});

// --- Authenticated Save Diagnostics Endpoint (infrastructure table internals restricted to HOST_ADMIN_EMAIL) ---
router.get('/diagnostics/save', async (req: AuthRequest, res) => {
  const started = Date.now();
  const host = isHostAdmin(req);
  const REQUIRED_TABLES = [
    'users',
    'user_preferences',
    'categories',
    'budgets',
    'expenses',
    'income_records',
    'salary_records',
    'financial_accounts',
    'account_transfers',
    'financial_goals',
    'goal_contributions',
    'lending_accounts',
    'borrowing_accounts',
    'payments',
    'payment_schedules',
    'transactions',
    'transaction_entries',
    'record_versions',
    'audit_logs',
    'idempotency_records',
    'daily_balance_snapshots',
  ];
  try {
    const userId = req.dbUserId!;
    const tableRes = await db.execute(
      sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`
    );
    const present = new Set((tableRes.rows ?? []).map((r: any) => String(r.table_name)));
    const missingTables = REQUIRED_TABLES.filter((t) => !present.has(t));

    const [expCount, incCount, salCount, payCount, auditLast] = await Promise.all([
      db.select({ count: sql<number>`count(*)::int` }).from(expenses).where(and(eq(expenses.userId, userId), eq(expenses.isArchived, false))),
      db.select({ count: sql<number>`count(*)::int` }).from(incomeRecords).where(and(eq(incomeRecords.userId, userId), eq(incomeRecords.isArchived, false))),
      db.select({ count: sql<number>`count(*)::int` }).from(salaryRecords).where(and(eq(salaryRecords.userId, userId), eq(salaryRecords.isArchived, false))),
      db.select({ count: sql<number>`count(*)::int` }).from(transactions).where(eq(transactions.userId, userId)),
      db.select({ createdAt: auditLogs.createdAt, action: auditLogs.action, entityType: auditLogs.entityType }).from(auditLogs).where(eq(auditLogs.userId, userId)).orderBy(desc(auditLogs.createdAt)).limit(1),
    ]);

    ok(res, {
      apiStatus: 'online',
      databaseStatus: 'connected',
      databaseLatencyMs: Date.now() - started,
      appVersion: '3.3.0',
      schemaStatus: missingTables.length === 0 ? 'ready' : 'missing_tables',
      ...(host ? { totalTablesPresent: present.size, missingTables } : {}),
      userRecordCounts: {
        expenses: expCount[0]?.count ?? 0,
        income: incCount[0]?.count ?? 0,
        salary: salCount[0]?.count ?? 0,
        ledgerTransactions: payCount[0]?.count ?? 0,
      },
      lastAuditEvent: auditLast[0] ?? null,
      checkedAt: new Date().toISOString(),
    });
  } catch (err) {
    handleDbError(res, err, 'Save diagnostics could not verify database readiness.');
  }
});

// --- Strictly Host-Only Infrastructure Diagnostics ---
router.get('/admin/diagnostics', async (req: AuthRequest, res) => {
  if (!isHostAdmin(req)) {
    return fail(res, 'FORBIDDEN', 'Host administrator access required.', 403);
  }
  const started = Date.now();
  try {
    const tableRes = await db.execute(
      sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`
    );
    const tables = (tableRes.rows ?? []).map((r: any) => String(r.table_name));
    ok(res, {
      hostEmailVerified: req.user?.email ?? null,
      databaseStatus: 'connected',
      databaseLatencyMs: Date.now() - started,
      totalTablesPresent: tables.length,
      tables,
      checkedAt: new Date().toISOString(),
    });
  } catch (err) {
    handleDbError(res, err, 'Failed to load host diagnostics');
  }
});

export default router;
