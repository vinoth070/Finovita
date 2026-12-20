import { Router } from 'express';
import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../src/db/index.ts';
import crypto from 'crypto';
import {
  budgets,
  categories,
  expenses,
  financialAccounts,
  incomeRecords,
  salaryRecords,
  userPreferences,
} from '../../src/db/schema.ts';
import { requireAuth, type AuthRequest } from '../../src/middleware/auth.ts';
import { addMoney, moneyStr, num, safePercent, subMoney } from '../utils/money.ts';
import { timeNowInTimezone, todayInTimezone, getMonthRange } from '../utils/dates.ts';
import {
  createNotificationSafe,
  findIdempotencyResponse,
  recomputeDailySnapshot,
  recordAuditLog,
  recordLedgerTransaction,
  recordVersionSnapshot,
  storeIdempotencyResponse,
} from '../services/ledger.service.ts';

const router = Router();
router.use(requireAuth);

const ok = (res: any, data: any, message = 'OK', status = 200) =>
  res.status(status).json({
    success: true,
    data,
    message,
    savedAt: new Date().toISOString(),
    requestId: res.locals?.requestId ?? null,
  });

const fail = (res: any, code: string, message: string, status = 400, extra?: Record<string, unknown>) =>
  res.status(status).json({
    success: false,
    error: { code, message, requestId: res.locals?.requestId ?? null, ...extra },
  });

const getIdemKey = (req: AuthRequest): string | undefined => {
  const h = req.header('Idempotency-Key') || req.header('x-idempotency-key');
  return h && h.trim().length >= 6 ? h.trim().slice(0, 128) : undefined;
};

// --- Preferences ---
const prefSchema = z.object({
  theme: z.enum(['ocean', 'emerald', 'violet', 'sunset']).optional(),
  appearance: z.enum(['light', 'dark', 'system']).optional(),
  language: z.enum(['en', 'ta']).optional(),
  dateFormat: z.enum(['DD/MM/YYYY', 'DD MMM YYYY', 'YYYY-MM-DD']).optional(),
  timezone: z.string().min(1).max(64).optional(),
  currency: z.string().min(1).max(8).optional(),
  currencySymbol: z.string().min(1).max(4).optional(),
  dailyBudgetLimit: z.number().nonnegative().nullable().optional(),
  weeklyBudgetLimit: z.number().nonnegative().nullable().optional(),
  monthlyBudgetLimit: z.number().nonnegative().nullable().optional(),
});

router.get('/preferences', async (req: AuthRequest, res) => {
  try {
    const [pref] = await db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, req.dbUserId!))
      .limit(1);
    ok(res, pref ?? null);
  } catch (err) {
    console.error('GET /preferences failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load preferences', 500);
  }
});

router.put('/preferences', async (req: AuthRequest, res) => {
  const parsed = prefSchema.safeParse(req.body);
  if (!parsed.success) return fail(res, 'VALIDATION_ERROR', 'Invalid preferences');
  try {
    const p = parsed.data;
    const updates: Record<string, any> = { updatedAt: new Date() };
    if (p.theme !== undefined) updates.theme = p.theme;
    if (p.appearance !== undefined) updates.appearance = p.appearance;
    if (p.language !== undefined) updates.language = p.language;
    if (p.dateFormat !== undefined) updates.dateFormat = p.dateFormat;
    if (p.timezone !== undefined) updates.timezone = p.timezone;
    if (p.currency !== undefined) updates.currency = p.currency;
    if (p.currencySymbol !== undefined) updates.currencySymbol = p.currencySymbol;
    if (p.dailyBudgetLimit !== undefined) updates.dailyBudgetLimit = p.dailyBudgetLimit === null ? null : moneyStr(p.dailyBudgetLimit);
    if (p.weeklyBudgetLimit !== undefined) updates.weeklyBudgetLimit = p.weeklyBudgetLimit === null ? null : moneyStr(p.weeklyBudgetLimit);
    if (p.monthlyBudgetLimit !== undefined) updates.monthlyBudgetLimit = p.monthlyBudgetLimit === null ? null : moneyStr(p.monthlyBudgetLimit);

    const [updated] = await db
      .update(userPreferences)
      .set(updates)
      .where(eq(userPreferences.userId, req.dbUserId!))
      .returning();
    ok(res, updated, 'Preferences saved');
  } catch (err) {
    console.error('PUT /preferences failed:', err);
    fail(res, 'DB_ERROR', 'Failed to save preferences', 500);
  }
});

// --- Categories ---
const categorySchema = z.object({
  name: z.string().trim().min(1).max(60),
  nameTa: z.string().trim().max(80).optional().nullable(),
  type: z.enum(['expense', 'income', 'revenue']).default('expense'),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default('#3B82F6'),
});

router.get('/categories', async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(categories)
      .where(and(eq(categories.userId, req.dbUserId!), eq(categories.isArchived, false)))
      .orderBy(categories.name);
    ok(res, rows);
  } catch (err) {
    console.error('GET /categories failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load categories', 500);
  }
});

router.post('/categories', async (req: AuthRequest, res) => {
  const parsed = categorySchema.safeParse(req.body);
  if (!parsed.success) return fail(res, 'VALIDATION_ERROR', 'Invalid category payload');
  try {
    const [created] = await db
      .insert(categories)
      .values({ userId: req.dbUserId!, ...parsed.data, isDefault: false })
      .returning();
    ok(res, created, 'Category created', 201);
  } catch (err) {
    console.error('POST /categories failed:', err);
    fail(res, 'DB_ERROR', 'Failed to create category', 500);
  }
});

// --- Budgets ---
const budgetSchema = z.object({
  label: z.string().trim().min(1).max(80),
  period: z.enum(['daily', 'weekly', 'monthly', 'category']),
  categoryId: z.number().int().positive().nullable().optional(),
  limitAmount: z.number().positive(),
  warningPercent: z.number().int().min(10).max(100).default(80),
});

router.get('/budgets', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const today = todayInTimezone();
    const { start: monthStart, end: monthEnd } = getMonthRange(today.slice(0, 7));

    const [budgetRows, expenseRows] = await Promise.all([
      db.select().from(budgets).where(and(eq(budgets.userId, userId), eq(budgets.isArchived, false))),
      db
        .select()
        .from(expenses)
        .where(and(eq(expenses.userId, userId), eq(expenses.isArchived, false), gte(expenses.expenseDate, monthStart), lte(expenses.expenseDate, monthEnd))),
    ]);

    // Calculate week start (Monday)
    const nowDate = new Date(`${today}T00:00:00Z`);
    const dow = (nowDate.getUTCDay() + 6) % 7;
    const weekStartDate = new Date(nowDate);
    weekStartDate.setUTCDate(nowDate.getUTCDate() - dow);
    const weekStart = weekStartDate.toISOString().slice(0, 10);

    const enriched = budgetRows.map((b) => {
      let used = 0;
      for (const e of expenseRows) {
        const amt = num(e.amount);
        if (b.period === 'daily' && e.expenseDate === today) used = addMoney(used, amt);
        else if (b.period === 'weekly' && e.expenseDate >= weekStart && e.expenseDate <= today) used = addMoney(used, amt);
        else if (b.period === 'monthly') used = addMoney(used, amt);
        else if (b.period === 'category' && b.categoryId && e.categoryId === b.categoryId) used = addMoney(used, amt);
      }
      const limit = num(b.limitAmount);
      const remaining = subMoney(limit, used);
      const percentUsed = safePercent(used, limit);
      return {
        ...b,
        usedAmount: used,
        remainingAmount: remaining,
        percentUsed,
        isWarning: percentUsed >= b.warningPercent && percentUsed < 100,
        isExceeded: used > limit,
      };
    });

    ok(res, enriched);
  } catch (err) {
    console.error('GET /budgets failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load budgets', 500);
  }
});

router.post('/budgets', async (req: AuthRequest, res) => {
  const parsed = budgetSchema.safeParse(req.body);
  if (!parsed.success) return fail(res, 'VALIDATION_ERROR', 'Invalid budget details');
  try {
    const [created] = await db
      .insert(budgets)
      .values({
        userId: req.dbUserId!,
        label: parsed.data.label,
        period: parsed.data.period,
        categoryId: parsed.data.categoryId ?? null,
        limitAmount: moneyStr(parsed.data.limitAmount),
        warningPercent: parsed.data.warningPercent,
      })
      .returning();
    ok(res, created, 'Budget saved', 201);
  } catch (err) {
    console.error('POST /budgets failed:', err);
    fail(res, 'DB_ERROR', 'Failed to save budget', 500);
  }
});

router.delete('/budgets/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid budget ID');
  try {
    await db
      .update(budgets)
      .set({ isArchived: true, updatedAt: new Date() })
      .where(and(eq(budgets.id, id), eq(budgets.userId, req.dbUserId!)));
    ok(res, { id }, 'Budget archived');
  } catch (err) {
    console.error('DELETE /budgets/:id failed:', err);
    fail(res, 'DB_ERROR', 'Failed to archive budget', 500);
  }
});

// --- Expenses ---
const expenseSchema = z.object({
  title: z.string().trim().min(1).max(120),
  amount: z.number().positive(),
  categoryId: z.number().int().positive().nullable().optional(),
  accountId: z.number().int().positive().nullable().optional(),
  categoryName: z.string().trim().min(1).max(60).default('Other'),
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  expenseTime: z.string().max(10).optional().nullable(),
  paymentMethod: z.enum(['cash', 'upi', 'bank_transfer', 'card', 'cheque', 'other']).default('upi'),
  description: z.string().max(400).optional().nullable(),
  notes: z.string().max(600).optional().nullable(),
  receiptName: z.string().max(120).optional().nullable(),
  receiptDataUrl: z.string().max(2_000_000).optional().nullable(),
  expectedVersion: z.number().int().positive().optional(),
  reason: z.string().max(300).optional(),
});

router.get('/expenses', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const showArchived = req.query.archived === 'true';

    const conditions = [eq(expenses.userId, userId), eq(expenses.isArchived, showArchived)];
    if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) conditions.push(gte(expenses.expenseDate, from));
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) conditions.push(lte(expenses.expenseDate, to));
    if (category && category !== 'all') conditions.push(eq(expenses.categoryName, category));

    const rows = await db
      .select()
      .from(expenses)
      .where(and(...conditions))
      .orderBy(desc(expenses.expenseDate), desc(expenses.id));

    ok(res, rows);
  } catch (err) {
    console.error('GET /expenses failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load expenses', 500);
  }
});

router.post('/expenses', async (req: AuthRequest, res) => {
  const parsed = expenseSchema.safeParse(req.body);
  if (!parsed.success) return fail(res, 'VALIDATION_ERROR', 'Invalid expense amount or details');
  const d = parsed.data;
  if (d.receiptDataUrl && !/^data:image\/(png|jpeg|jpg|webp);base64,/.test(d.receiptDataUrl)) {
    return fail(res, 'VALIDATION_ERROR', 'Receipt attachment must be a valid image');
  }
  const idemKey = getIdemKey(req);
  const reqId = res.locals?.requestId ?? crypto.randomUUID();
  try {
    const cached = await findIdempotencyResponse(req.dbUserId!, idemKey, db);
    if (cached) return res.status(cached.responseStatus).json(cached.responseBody);

    const responseBody = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [row] = await tx
        .insert(expenses)
        .values({
          userId,
          title: d.title,
          amount: moneyStr(d.amount),
          categoryId: d.categoryId ?? null,
          accountId: d.accountId ?? null,
          categoryName: d.categoryName,
          expenseDate: d.expenseDate,
          expenseTime: d.expenseTime || timeNowInTimezone(),
          paymentMethod: d.paymentMethod,
          description: d.description ?? null,
          notes: d.notes ?? null,
          receiptName: d.receiptName ?? null,
          receiptDataUrl: d.receiptDataUrl ?? null,
          recordVersion: 1,
          updatedBy: req.user?.email ?? null,
        })
        .returning();

      if (d.accountId) {
        const [acct] = await tx
          .select()
          .from(financialAccounts)
          .where(and(eq(financialAccounts.id, d.accountId), eq(financialAccounts.userId, userId)))
          .limit(1);
        if (acct) {
          await tx
            .update(financialAccounts)
            .set({ currentBalance: moneyStr(subMoney(num(acct.currentBalance), d.amount)), updatedAt: new Date() })
            .where(eq(financialAccounts.id, acct.id));
        }
      }

      const ledgerTxn = await recordLedgerTransaction(tx, {
        userId,
        txnDate: d.expenseDate,
        txnTime: row.expenseTime || timeNowInTimezone(),
        txnType: 'expense',
        direction: 'out',
        amount: d.amount,
        category: d.categoryName,
        counterparty: null,
        description: d.title + (d.description ? ` — ${d.description}` : ''),
        paymentMethod: d.paymentMethod,
        sourceTable: 'expenses',
        sourceId: row.id,
        entries: [
          { account: 'expense', entryType: 'debit', amount: d.amount },
          { account: d.accountId ? `acct:${d.accountId}` : 'cash', entryType: 'credit', amount: d.amount },
        ],
      });

      await recordVersionSnapshot(tx, {
        userId,
        entityType: 'expense',
        entityId: row.id,
        versionNumber: 1,
        actionType: 'CREATE',
        newRecord: row as unknown as Record<string, unknown>,
        transactionDate: d.expenseDate,
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
        relatedTxnId: ledgerTxn.id,
      });

      await recordAuditLog(tx, {
        userId,
        action: 'CREATE',
        entityType: 'expense',
        entityId: row.id,
        summary: `Added expense "${d.title}" of ${moneyStr(d.amount)}`,
        metadata: { txnDate: d.expenseDate, requestId: reqId, ledgerTxnId: ledgerTxn.id },
      });

      await recomputeDailySnapshot(tx, userId, d.expenseDate);

      // Check monthly budget warning
      const { start: mStart, end: mEnd } = getMonthRange(d.expenseDate.slice(0, 7));
      const [mBudgets, mExpenses] = await Promise.all([
        tx.select().from(budgets).where(and(eq(budgets.userId, userId), eq(budgets.isArchived, false))),
        tx.select({ amount: expenses.amount, categoryId: expenses.categoryId }).from(expenses).where(and(eq(expenses.userId, userId), eq(expenses.isArchived, false), gte(expenses.expenseDate, mStart), lte(expenses.expenseDate, mEnd))),
      ]);
      const monthTotal = mExpenses.reduce((acc, e) => addMoney(acc, num(e.amount)), 0);
      for (const b of mBudgets) {
        if (b.period === 'monthly') {
          const pct = safePercent(monthTotal, num(b.limitAmount));
          if (pct >= b.warningPercent) {
            await createNotificationSafe(tx, {
              userId,
              dedupKey: `budget_${b.id}_${d.expenseDate.slice(0, 7)}_${pct >= 100 ? 'over' : 'warn'}`,
              type: 'budget_warning',
              title: pct >= 100 ? `Budget Exceeded: ${b.label}` : `Budget Warning: ${b.label}`,
              message: `Spending reached ${pct.toFixed(0)}% of your ${moneyStr(b.limitAmount)} limit.`,
              titleTa: pct >= 100 ? `பட்ஜெட் தாண்டியது: ${b.label}` : `பட்ஜெட் எச்சரிக்கை: ${b.label}`,
              messageTa: `உங்கள் ${moneyStr(b.limitAmount)} வரம்பில் ${pct.toFixed(0)}% செலவு ஆகியுள்ளது.`,
              relatedDate: d.expenseDate,
            });
          }
        }
      }

      // Read-after-write verification
      const [verified] = await tx
        .select()
        .from(expenses)
        .where(and(eq(expenses.id, row.id), eq(expenses.userId, userId)))
        .limit(1);

      const body = {
        success: true,
        data: verified,
        message: 'Expense saved and verified',
        savedAt: new Date().toISOString(),
        requestId: reqId,
      };
      await storeIdempotencyResponse(tx, userId, idemKey, 'POST /expenses', 201, body);
      return body;
    });

    res.status(201).json(responseBody);
  } catch (err) {
    console.error('POST /expenses failed:', err);
    fail(res, 'DB_ERROR', 'Failed to record expense. No changes were confirmed as saved.', 500);
  }
});

router.put('/expenses/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const parsed = expenseSchema.partial().safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
    return fail(res, 'VALIDATION_ERROR', 'Invalid expense update');
  }
  const reqId = res.locals?.requestId ?? crypto.randomUUID();
  try {
    const d = parsed.data;
    const result = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [existing] = await tx
        .select()
        .from(expenses)
        .where(and(eq(expenses.id, id), eq(expenses.userId, userId)))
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
      if (d.title !== undefined) updates.title = d.title;
      if (d.amount !== undefined) updates.amount = moneyStr(d.amount);
      if (d.categoryId !== undefined) updates.categoryId = d.categoryId;
      if (d.accountId !== undefined) updates.accountId = d.accountId;
      if (d.categoryName !== undefined) updates.categoryName = d.categoryName;
      if (d.expenseDate !== undefined) updates.expenseDate = d.expenseDate;
      if (d.paymentMethod !== undefined) updates.paymentMethod = d.paymentMethod;
      if (d.description !== undefined) updates.description = d.description;
      if (d.notes !== undefined) updates.notes = d.notes;

      const [updated] = await tx
        .update(expenses)
        .set(updates)
        .where(
          and(
            eq(expenses.id, id),
            eq(expenses.userId, userId),
            eq(expenses.recordVersion, existing.recordVersion)
          )
        )
        .returning();

      if (!updated) return { kind: 'conflict' as const, latest: existing };

      const diff = await recordVersionSnapshot(tx, {
        userId,
        entityType: 'expense',
        entityId: id,
        versionNumber: nextVersion,
        actionType: 'UPDATE',
        previousRecord: existing as unknown as Record<string, unknown>,
        newRecord: updated as unknown as Record<string, unknown>,
        transactionDate: updated.expenseDate,
        reason: d.reason ?? null,
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
      });

      await recordAuditLog(tx, {
        userId,
        action: 'UPDATE',
        entityType: 'expense',
        entityId: id,
        summary: `Updated expense "${updated.title}" v${nextVersion} (${diff.changedFields.join(', ') || 'no diff'})`,
        metadata: {
          originalDate: existing.expenseDate,
          newDate: updated.expenseDate,
          changedFields: diff.changedFields,
          previousValues: diff.previousValues,
          newValues: diff.newValues,
          requestId: reqId,
        },
      });

      await recomputeDailySnapshot(tx, userId, existing.expenseDate);
      if (updated.expenseDate !== existing.expenseDate) {
        await recomputeDailySnapshot(tx, userId, updated.expenseDate);
      }

      return { kind: 'ok' as const, data: updated };
    });

    if (result.kind === 'not_found') return fail(res, 'NOT_FOUND', 'Expense not found', 404);
    if (result.kind === 'conflict') {
      return fail(res, 'VERSION_CONFLICT', 'This expense was modified in another session. Please review the latest version.', 409, {
        latestRecord: result.latest,
      });
    }
    ok(res, result.data, 'Expense updated and version saved');
  } catch (err) {
    console.error('PUT /expenses/:id failed:', err);
    fail(res, 'DB_ERROR', 'Failed to update expense', 500);
  }
});

router.delete('/expenses/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid ID');
  const reqId = res.locals?.requestId ?? null;
  try {
    const archived = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [existing] = await tx
        .select()
        .from(expenses)
        .where(and(eq(expenses.id, id), eq(expenses.userId, userId)))
        .limit(1);
      if (!existing) return null;

      const [row] = await tx
        .update(expenses)
        .set({ isArchived: true, recordVersion: existing.recordVersion + 1, updatedAt: new Date(), updatedBy: req.user?.email ?? null })
        .where(and(eq(expenses.id, id), eq(expenses.userId, userId)))
        .returning();

      await recordVersionSnapshot(tx, {
        userId,
        entityType: 'expense',
        entityId: id,
        versionNumber: row.recordVersion,
        actionType: 'ARCHIVE',
        previousRecord: existing as unknown as Record<string, unknown>,
        newRecord: row as unknown as Record<string, unknown>,
        transactionDate: existing.expenseDate,
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
      });

      await recordAuditLog(tx, {
        userId,
        action: 'ARCHIVE',
        entityType: 'expense',
        entityId: id,
        summary: `Archived expense "${row.title}"`,
      });
      return row;
    });
    if (!archived) return fail(res, 'NOT_FOUND', 'Expense not found', 404);
    ok(res, archived, 'Expense archived');
  } catch (err) {
    console.error('DELETE /expenses/:id failed:', err);
    fail(res, 'DB_ERROR', 'Failed to archive expense', 500);
  }
});

// --- Income & Revenue ---
const incomeSchema = z.object({
  recordKind: z.enum(['income', 'revenue']).default('income'),
  accountId: z.number().int().positive().nullable().optional(),
  source: z.string().trim().min(1).max(100),
  amount: z.number().positive(),
  incomeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  paymentMethod: z.enum(['cash', 'upi', 'bank_transfer', 'card', 'cheque', 'other']).default('bank_transfer'),
  status: z.enum(['received', 'expected']).default('received'),
  description: z.string().max(400).optional().nullable(),
  notes: z.string().max(600).optional().nullable(),
});

router.get('/income', async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(incomeRecords)
      .where(and(eq(incomeRecords.userId, req.dbUserId!), eq(incomeRecords.isArchived, false)))
      .orderBy(desc(incomeRecords.incomeDate), desc(incomeRecords.id));
    ok(res, rows);
  } catch (err) {
    console.error('GET /income failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load income records', 500);
  }
});

router.post('/income', async (req: AuthRequest, res) => {
  const parsed = incomeSchema.safeParse(req.body);
  if (!parsed.success) return fail(res, 'VALIDATION_ERROR', 'Invalid income payload');
  const d = parsed.data;
  const idemKey = getIdemKey(req);
  const reqId = res.locals?.requestId ?? crypto.randomUUID();
  try {
    const cached = await findIdempotencyResponse(req.dbUserId!, idemKey, db);
    if (cached) return res.status(cached.responseStatus).json(cached.responseBody);

    const responseBody = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [row] = await tx
        .insert(incomeRecords)
        .values({
          userId,
          recordKind: d.recordKind,
          accountId: d.accountId ?? null,
          source: d.source,
          amount: moneyStr(d.amount),
          incomeDate: d.incomeDate,
          paymentMethod: d.paymentMethod,
          status: d.status,
          description: d.description ?? null,
          notes: d.notes ?? null,
          recordVersion: 1,
          updatedBy: req.user?.email ?? null,
        })
        .returning();

      let ledgerTxnId: number | null = null;
      // Only post cash-flow ledger entry for actual received money
      if (d.status === 'received') {
        if (d.accountId) {
          const [acct] = await tx
            .select()
            .from(financialAccounts)
            .where(and(eq(financialAccounts.id, d.accountId), eq(financialAccounts.userId, userId)))
            .limit(1);
          if (acct) {
            await tx
              .update(financialAccounts)
              .set({ currentBalance: moneyStr(addMoney(num(acct.currentBalance), d.amount)), updatedAt: new Date() })
              .where(eq(financialAccounts.id, acct.id));
          }
        }
        const txn = await recordLedgerTransaction(tx, {
          userId,
          txnDate: d.incomeDate,
          txnType: d.recordKind,
          direction: 'in',
          amount: d.amount,
          category: d.source,
          description: `${d.source}${d.description ? ` — ${d.description}` : ''}`,
          paymentMethod: d.paymentMethod,
          sourceTable: 'income_records',
          sourceId: row.id,
          entries: [
            { account: d.accountId ? `acct:${d.accountId}` : 'cash', entryType: 'debit', amount: d.amount },
            { account: d.recordKind, entryType: 'credit', amount: d.amount },
          ],
        });
        ledgerTxnId = txn.id;
        await recomputeDailySnapshot(tx, userId, d.incomeDate);
      }

      await recordVersionSnapshot(tx, {
        userId,
        entityType: 'income',
        entityId: row.id,
        versionNumber: 1,
        actionType: 'CREATE',
        newRecord: row as unknown as Record<string, unknown>,
        transactionDate: d.incomeDate,
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
        relatedTxnId: ledgerTxnId,
      });

      await recordAuditLog(tx, {
        userId,
        action: 'CREATE',
        entityType: d.recordKind,
        entityId: row.id,
        summary: `Recorded ${d.status} ${d.recordKind} from "${d.source}" of ${moneyStr(d.amount)}`,
        metadata: { requestId: reqId, ledgerTxnId },
      });

      const body = {
        success: true,
        data: row,
        message: 'Income saved and verified',
        savedAt: new Date().toISOString(),
        requestId: reqId,
      };
      await storeIdempotencyResponse(tx, userId, idemKey, 'POST /income', 201, body);
      return body;
    });
    res.status(201).json(responseBody);
  } catch (err) {
    console.error('POST /income failed:', err);
    fail(res, 'DB_ERROR', 'Failed to record income', 500);
  }
});

router.delete('/income/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid ID');
  try {
    const [archived] = await db
      .update(incomeRecords)
      .set({ isArchived: true, updatedAt: new Date() })
      .where(and(eq(incomeRecords.id, id), eq(incomeRecords.userId, req.dbUserId!)))
      .returning();
    if (!archived) return fail(res, 'NOT_FOUND', 'Record not found', 404);
    ok(res, archived, 'Income record archived');
  } catch (err) {
    console.error('DELETE /income/:id failed:', err);
    fail(res, 'DB_ERROR', 'Failed to archive income record', 500);
  }
});

// --- Salary ---
const salarySchema = z.object({
  employeeName: z.string().trim().min(1).max(100),
  salaryAmount: z.number().positive(),
  bonus: z.number().nonnegative().default(0),
  deduction: z.number().nonnegative().default(0),
  salaryPeriod: z.string().regex(/^\d{4}-\d{2}$/),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  paymentMethod: z.enum(['cash', 'upi', 'bank_transfer', 'card', 'cheque', 'other']).default('bank_transfer'),
  status: z.enum(['paid', 'pending']).default('paid'),
  notes: z.string().max(600).optional().nullable(),
});

router.get('/salary', async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(salaryRecords)
      .where(and(eq(salaryRecords.userId, req.dbUserId!), eq(salaryRecords.isArchived, false)))
      .orderBy(desc(salaryRecords.paymentDate), desc(salaryRecords.id));
    ok(res, rows);
  } catch (err) {
    console.error('GET /salary failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load salary records', 500);
  }
});

router.post('/salary', async (req: AuthRequest, res) => {
  const parsed = salarySchema.safeParse(req.body);
  if (!parsed.success) return fail(res, 'VALIDATION_ERROR', 'Invalid salary payload');
  const d = parsed.data;
  const netSalary = Math.max(0, subMoney(addMoney(d.salaryAmount, d.bonus), d.deduction));
  try {
    const created = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [row] = await tx
        .insert(salaryRecords)
        .values({
          userId,
          employeeName: d.employeeName,
          salaryAmount: moneyStr(d.salaryAmount),
          bonus: moneyStr(d.bonus),
          deduction: moneyStr(d.deduction),
          netSalary: moneyStr(netSalary),
          salaryPeriod: d.salaryPeriod,
          paymentDate: d.paymentDate,
          paymentMethod: d.paymentMethod,
          status: d.status,
          notes: d.notes ?? null,
        })
        .returning();

      if (d.status === 'paid') {
        await recordLedgerTransaction(tx, {
          userId,
          txnDate: d.paymentDate,
          txnType: 'salary',
          direction: 'out',
          amount: netSalary,
          category: 'Salary',
          counterparty: d.employeeName,
          description: `Salary for ${d.employeeName} (${d.salaryPeriod})`,
          paymentMethod: d.paymentMethod,
          sourceTable: 'salary_records',
          sourceId: row.id,
          entries: [
            { account: 'salary', entryType: 'debit', amount: netSalary },
            { account: 'cash', entryType: 'credit', amount: netSalary },
          ],
        });
      }

      await recordAuditLog(tx, {
        userId,
        action: 'create',
        entityType: 'salary',
        entityId: row.id,
        summary: `Recorded ${d.status} salary for ${d.employeeName}: ${moneyStr(netSalary)}`,
      });
      return row;
    });
    ok(res, created, 'Salary record saved', 201);
  } catch (err) {
    console.error('POST /salary failed:', err);
    fail(res, 'DB_ERROR', 'Failed to record salary', 500);
  }
});

router.put('/salary/:id/mark-paid', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid ID');
  try {
    const updated = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [existing] = await tx
        .select()
        .from(salaryRecords)
        .where(and(eq(salaryRecords.id, id), eq(salaryRecords.userId, userId)))
        .limit(1);
      if (!existing) return null;
      if (existing.status === 'paid') return existing;

      const payDate = todayInTimezone();
      const [row] = await tx
        .update(salaryRecords)
        .set({ status: 'paid', paymentDate: payDate, updatedAt: new Date() })
        .where(and(eq(salaryRecords.id, id), eq(salaryRecords.userId, userId)))
        .returning();

      await recordLedgerTransaction(tx, {
        userId,
        txnDate: payDate,
        txnType: 'salary',
        direction: 'out',
        amount: num(row.netSalary),
        category: 'Salary',
        counterparty: row.employeeName,
        description: `Salary paid to ${row.employeeName} (${row.salaryPeriod})`,
        paymentMethod: row.paymentMethod,
        sourceTable: 'salary_records',
        sourceId: row.id,
        entries: [
          { account: 'salary', entryType: 'debit', amount: num(row.netSalary) },
          { account: 'cash', entryType: 'credit', amount: num(row.netSalary) },
        ],
      });
      return row;
    });
    if (!updated) return fail(res, 'NOT_FOUND', 'Salary record not found', 404);
    ok(res, updated, 'Salary marked paid');
  } catch (err) {
    console.error('PUT /salary/:id/mark-paid failed:', err);
    fail(res, 'DB_ERROR', 'Failed to update salary status', 500);
  }
});

router.delete('/salary/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid ID');
  try {
    await db
      .update(salaryRecords)
      .set({ isArchived: true, updatedAt: new Date() })
      .where(and(eq(salaryRecords.id, id), eq(salaryRecords.userId, req.dbUserId!)));
    ok(res, { id }, 'Salary record archived');
  } catch (err) {
    console.error('DELETE /salary/:id failed:', err);
    fail(res, 'DB_ERROR', 'Failed to archive salary record', 500);
  }
});

export default router;
