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
import { fail, failValidation, getIdemKey, handleDbError, ok } from '../utils/http.ts';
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

async function resolveCategoryId(
  tx: any,
  userId: number,
  categoryId: number | null | undefined,
  categoryName: string | undefined
): Promise<{ categoryId: number | null; categoryName: string }> {
  if (categoryId) {
    const [found] = await tx
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(and(eq(categories.id, categoryId), eq(categories.userId, userId)))
      .limit(1);
    if (found) return { categoryId: found.id, categoryName: categoryName || found.name };
  }
  if (categoryName) {
    const [byName] = await tx
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(and(eq(categories.userId, userId), eq(categories.name, categoryName)))
      .limit(1);
    if (byName) return { categoryId: byName.id, categoryName: byName.name };
  }
  return { categoryId: null, categoryName: categoryName || 'Other' };
}

async function applyAccountDelta(tx: any, userId: number, accountId: number, delta: number) {
  const [acct] = await tx
    .select()
    .from(financialAccounts)
    .where(and(eq(financialAccounts.id, accountId), eq(financialAccounts.userId, userId)))
    .limit(1);
  if (!acct) throw new Error('ACCOUNT_NOT_FOUND');
  const nextBal = delta >= 0 ? addMoney(num(acct.currentBalance), delta) : subMoney(num(acct.currentBalance), Math.abs(delta));
  await tx
    .update(financialAccounts)
    .set({ currentBalance: moneyStr(nextBal), updatedAt: new Date() })
    .where(and(eq(financialAccounts.id, acct.id), eq(financialAccounts.userId, userId)));
  return acct;
}

async function evaluateBudgetAlerts(tx: any, userId: number, expenseDate: string) {
  const monthKey = expenseDate.slice(0, 7);
  const { start: mStart, end: mEnd } = getMonthRange(monthKey);
  const [mBudgets, mExpenses] = await Promise.all([
    tx.select().from(budgets).where(and(eq(budgets.userId, userId), eq(budgets.isArchived, false))),
    tx
      .select({ amount: expenses.amount, categoryId: expenses.categoryId, categoryName: expenses.categoryName })
      .from(expenses)
      .where(
        and(
          eq(expenses.userId, userId),
          eq(expenses.isArchived, false),
          gte(expenses.expenseDate, mStart),
          lte(expenses.expenseDate, mEnd)
        )
      ),
  ]);
  const catRows = await tx
    .select({ id: categories.id, name: categories.name })
    .from(categories)
    .where(eq(categories.userId, userId));
  const catNameById = new Map<number, string>(catRows.map((c: any) => [c.id, c.name]));

  const monthTotal = mExpenses.reduce((acc: number, e: any) => addMoney(acc, num(e.amount)), 0);
  for (const b of mBudgets) {
    let used = 0;
    if (b.period === 'monthly') {
      used = monthTotal;
    } else if (b.period === 'category') {
      const targetName = (b.categoryId && catNameById.get(b.categoryId)) || b.label;
      used = mExpenses
        .filter(
          (e: any) =>
            (b.categoryId && e.categoryId === b.categoryId) ||
            (targetName && String(e.categoryName).toLowerCase() === String(targetName).toLowerCase())
        )
        .reduce((acc: number, e: any) => addMoney(acc, num(e.amount)), 0);
    } else {
      continue;
    }
    const pct = safePercent(used, num(b.limitAmount));
    if (pct >= b.warningPercent) {
      await createNotificationSafe(tx, {
        userId,
        dedupKey: `budget_${b.id}_${monthKey}_${pct >= 100 ? 'over' : 'warn'}`,
        type: 'budget_warning',
        title: pct >= 100 ? `Budget Exceeded: ${b.label}` : `Budget Warning: ${b.label}`,
        message: `Spending reached ${pct.toFixed(0)}% of your ${moneyStr(b.limitAmount)} limit (${monthKey}).`,
        titleTa: pct >= 100 ? `பட்ஜெட் தாண்டியது: ${b.label}` : `பட்ஜெட் எச்சரிக்கை: ${b.label}`,
        messageTa: `${monthKey} மாத ${moneyStr(b.limitAmount)} வரம்பில் ${pct.toFixed(0)}% செலவு ஆகியுள்ளது.`,
        relatedDate: expenseDate,
      });
    }
  }
}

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
    handleDbError(res, err, 'Failed to load preferences');
  }
});

router.put('/preferences', async (req: AuthRequest, res) => {
  const parsed = prefSchema.safeParse(req.body);
  if (!parsed.success) return failValidation(res, parsed.error);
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
    if (!updated) {
      const [inserted] = await db
        .insert(userPreferences)
        .values({ userId: req.dbUserId!, ...updates })
        .returning();
      return ok(res, inserted, 'Preferences saved');
    }
    ok(res, updated, 'Preferences saved');
  } catch (err) {
    handleDbError(res, err, 'Failed to save preferences');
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
    handleDbError(res, err, 'Failed to load categories');
  }
});

router.post('/categories', async (req: AuthRequest, res) => {
  const parsed = categorySchema.safeParse(req.body);
  if (!parsed.success) return failValidation(res, parsed.error);
  const idemKey = getIdemKey(req);
  try {
    const cached = await findIdempotencyResponse(req.dbUserId!, idemKey, db);
    if (cached) return res.status(cached.responseStatus).json(cached.responseBody);

    const body = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(categories)
        .values({ userId: req.dbUserId!, ...parsed.data, isDefault: false })
        .returning();
      await recordAuditLog(tx, {
        userId: req.dbUserId!,
        action: 'CREATE',
        entityType: 'category',
        entityId: created.id,
        summary: `Created category "${created.name}"`,
        metadata: { requestId: res.locals?.requestId ?? null },
      });
      const resp = {
        success: true,
        data: created,
        message: 'Category created',
        savedAt: new Date().toISOString(),
        requestId: res.locals?.requestId ?? null,
      };
      await storeIdempotencyResponse(tx, req.dbUserId!, idemKey, 'POST /categories', 201, resp);
      return resp;
    });
    res.status(201).json(body);
  } catch (err) {
    handleDbError(res, err, 'Failed to create category');
  }
});

// --- Budgets (with ?month=YYYY-MM planning support & category alerts) ---
const budgetSchema = z.object({
  label: z.string().trim().min(1).max(80),
  period: z.enum(['daily', 'weekly', 'monthly', 'category']),
  categoryId: z.number().int().positive().nullable().optional(),
  limitAmount: z.number().positive(),
  warningPercent: z.number().int().min(10).max(100).default(80),
  expectedVersion: z.number().int().positive().optional(),
});

router.get('/budgets', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const today = todayInTimezone();
    const rawMonth = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
      ? req.query.month
      : today.slice(0, 7);
    const { start: monthStart, end: monthEnd } = getMonthRange(rawMonth);

    const [budgetRows, expenseRows, catRows] = await Promise.all([
      db.select().from(budgets).where(and(eq(budgets.userId, userId), eq(budgets.isArchived, false))).orderBy(budgets.period, budgets.label),
      db
        .select()
        .from(expenses)
        .where(
          and(
            eq(expenses.userId, userId),
            eq(expenses.isArchived, false),
            gte(expenses.expenseDate, monthStart),
            lte(expenses.expenseDate, monthEnd)
          )
        ),
      db
        .select({ id: categories.id, name: categories.name, nameTa: categories.nameTa, color: categories.color })
        .from(categories)
        .where(and(eq(categories.userId, userId), eq(categories.isArchived, false))),
    ]);

    const catById = new Map(catRows.map((c) => [c.id, c]));

    // Calculate week start (Monday) relative to today
    const nowDate = new Date(`${today}T00:00:00Z`);
    const dow = (nowDate.getUTCDay() + 6) % 7;
    const weekStartDate = new Date(nowDate);
    weekStartDate.setUTCDate(nowDate.getUTCDate() - dow);
    const weekStart = weekStartDate.toISOString().slice(0, 10);

    const enriched = budgetRows.map((b) => {
      const linkedCat = b.categoryId ? catById.get(b.categoryId) ?? null : null;
      let used = 0;
      let matchedCount = 0;
      for (const e of expenseRows) {
        const amt = num(e.amount);
        if (b.period === 'daily' && e.expenseDate === today) {
          used = addMoney(used, amt);
          matchedCount += 1;
        } else if (b.period === 'weekly' && e.expenseDate >= weekStart && e.expenseDate <= today) {
          used = addMoney(used, amt);
          matchedCount += 1;
        } else if (b.period === 'monthly') {
          used = addMoney(used, amt);
          matchedCount += 1;
        } else if (b.period === 'category') {
          const matchesId = Boolean(b.categoryId && e.categoryId === b.categoryId);
          const matchesName = Boolean(
            (linkedCat?.name && e.categoryName.toLowerCase() === linkedCat.name.toLowerCase()) ||
              (!linkedCat && e.categoryName.toLowerCase() === b.label.toLowerCase())
          );
          if (matchesId || matchesName) {
            used = addMoney(used, amt);
            matchedCount += 1;
          }
        }
      }
      const limit = num(b.limitAmount);
      const remaining = subMoney(limit, used);
      const percentUsed = safePercent(used, limit);
      const isExceeded = used > limit;
      const isWarning = !isExceeded && percentUsed >= b.warningPercent;
      return {
        ...b,
        month: rawMonth,
        categoryName: linkedCat?.name ?? null,
        categoryNameTa: linkedCat?.nameTa ?? null,
        categoryColor: linkedCat?.color ?? '#3B82F6',
        usedAmount: used,
        remainingAmount: remaining,
        percentUsed,
        matchedExpenseCount: matchedCount,
        isWarning,
        isExceeded,
        alertStatus: isExceeded ? 'exceeded' : isWarning ? 'warning' : 'on_track',
      };
    });

    ok(res, enriched);
  } catch (err) {
    handleDbError(res, err, 'Failed to load budgets');
  }
});

router.post('/budgets', async (req: AuthRequest, res) => {
  const parsed = budgetSchema.safeParse(req.body);
  if (!parsed.success) return failValidation(res, parsed.error);
  const d = parsed.data;
  const idemKey = getIdemKey(req);
  const reqId = res.locals?.requestId ?? crypto.randomUUID();
  try {
    const cached = await findIdempotencyResponse(req.dbUserId!, idemKey, db);
    if (cached) return res.status(cached.responseStatus).json(cached.responseBody);

    const body = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      let resolvedCatId: number | null = d.categoryId ?? null;
      if (d.period === 'category' && !resolvedCatId) {
        const [byName] = await tx
          .select({ id: categories.id })
          .from(categories)
          .where(and(eq(categories.userId, userId), eq(categories.name, d.label)))
          .limit(1);
        resolvedCatId = byName?.id ?? null;
      }

      const [created] = await tx
        .insert(budgets)
        .values({
          userId,
          label: d.label,
          period: d.period,
          categoryId: resolvedCatId,
          limitAmount: moneyStr(d.limitAmount),
          warningPercent: d.warningPercent,
          recordVersion: 1,
          updatedBy: req.user?.email ?? null,
        })
        .returning();

      await recordVersionSnapshot(tx, {
        userId,
        entityType: 'budget',
        entityId: created.id,
        versionNumber: 1,
        actionType: 'CREATE',
        newRecord: created as unknown as Record<string, unknown>,
        transactionDate: todayInTimezone(),
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
      });

      await recordAuditLog(tx, {
        userId,
        action: 'CREATE',
        entityType: 'budget',
        entityId: created.id,
        summary: `Created ${d.period} budget "${d.label}" with limit ${moneyStr(d.limitAmount)} (alert at ${d.warningPercent}%)`,
        metadata: { requestId: reqId },
      });

      const resp = {
        success: true,
        data: created,
        message: 'Budget saved and verified',
        savedAt: new Date().toISOString(),
        requestId: reqId,
      };
      await storeIdempotencyResponse(tx, userId, idemKey, 'POST /budgets', 201, resp);
      return resp;
    });
    res.status(201).json(body);
  } catch (err) {
    handleDbError(res, err, 'Failed to save budget');
  }
});

router.put('/budgets/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const parsed = budgetSchema.partial().safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid budget ID');
  if (!parsed.success) return failValidation(res, parsed.error);
  const d = parsed.data;
  const reqId = res.locals?.requestId ?? crypto.randomUUID();
  try {
    const result = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [existing] = await tx
        .select()
        .from(budgets)
        .where(and(eq(budgets.id, id), eq(budgets.userId, userId)))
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
      if (d.label !== undefined) updates.label = d.label;
      if (d.period !== undefined) updates.period = d.period;
      if (d.categoryId !== undefined) updates.categoryId = d.categoryId;
      if (d.limitAmount !== undefined) updates.limitAmount = moneyStr(d.limitAmount);
      if (d.warningPercent !== undefined) updates.warningPercent = d.warningPercent;

      const [updated] = await tx
        .update(budgets)
        .set(updates)
        .where(and(eq(budgets.id, id), eq(budgets.userId, userId), eq(budgets.recordVersion, existing.recordVersion)))
        .returning();
      if (!updated) return { kind: 'conflict' as const, latest: existing };

      const diff = await recordVersionSnapshot(tx, {
        userId,
        entityType: 'budget',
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
        userId,
        action: 'UPDATE',
        entityType: 'budget',
        entityId: id,
        summary: `Updated budget "${updated.label}" v${nextVersion} (${diff.changedFields.join(', ') || 'no diff'})`,
        metadata: { requestId: reqId, changedFields: diff.changedFields },
      });

      return { kind: 'ok' as const, data: updated };
    });

    if (result.kind === 'not_found') return fail(res, 'NOT_FOUND', 'Budget not found', 404);
    if (result.kind === 'conflict') {
      return fail(res, 'VERSION_CONFLICT', 'This budget was updated elsewhere. Review the latest version before saving.', 409, {
        latestRecord: result.latest,
      });
    }
    ok(res, result.data, 'Budget updated and verified');
  } catch (err) {
    handleDbError(res, err, 'Failed to update budget');
  }
});

router.delete('/budgets/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid budget ID');
  try {
    const reqId = res.locals?.requestId ?? null;
    const archived = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [existing] = await tx
        .select()
        .from(budgets)
        .where(and(eq(budgets.id, id), eq(budgets.userId, userId)))
        .limit(1);
      if (!existing) return null;

      const [row] = await tx
        .update(budgets)
        .set({ isArchived: true, recordVersion: existing.recordVersion + 1, updatedAt: new Date(), updatedBy: req.user?.email ?? null })
        .where(and(eq(budgets.id, id), eq(budgets.userId, userId)))
        .returning();

      await recordAuditLog(tx, {
        userId,
        action: 'ARCHIVE',
        entityType: 'budget',
        entityId: id,
        summary: `Archived budget "${existing.label}"`,
        metadata: { requestId: reqId },
      });
      return row;
    });
    if (!archived) return fail(res, 'NOT_FOUND', 'Budget not found', 404);
    ok(res, { id }, 'Budget archived');
  } catch (err) {
    handleDbError(res, err, 'Failed to archive budget');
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
    handleDbError(res, err, 'Failed to load expenses');
  }
});

router.post('/expenses', async (req: AuthRequest, res) => {
  const parsed = expenseSchema.safeParse(req.body);
  if (!parsed.success) return failValidation(res, parsed.error);
  const d = parsed.data;
  if (d.receiptDataUrl && !/^data:image\/(png|jpeg|jpg|webp);base64,/.test(d.receiptDataUrl)) {
    return fail(res, 'VALIDATION_ERROR', 'Receipt attachment must be a valid PNG, JPEG, or WebP image.');
  }
  const idemKey = getIdemKey(req);
  const reqId = res.locals?.requestId ?? crypto.randomUUID();
  try {
    const cached = await findIdempotencyResponse(req.dbUserId!, idemKey, db);
    if (cached) return res.status(cached.responseStatus).json(cached.responseBody);

    const responseBody = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const resolvedCat = await resolveCategoryId(tx, userId, d.categoryId, d.categoryName);

      if (d.accountId) {
        await applyAccountDelta(tx, userId, d.accountId, -d.amount);
      }

      const [row] = await tx
        .insert(expenses)
        .values({
          userId,
          title: d.title,
          amount: moneyStr(d.amount),
          categoryId: resolvedCat.categoryId,
          accountId: d.accountId ?? null,
          categoryName: resolvedCat.categoryName,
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

      const ledgerTxn = await recordLedgerTransaction(tx, {
        userId,
        txnDate: d.expenseDate,
        txnTime: row.expenseTime || timeNowInTimezone(),
        txnType: 'expense',
        direction: 'out',
        amount: d.amount,
        category: resolvedCat.categoryName,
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
      await evaluateBudgetAlerts(tx, userId, d.expenseDate);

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
  } catch (err: any) {
    if (err?.message === 'ACCOUNT_NOT_FOUND') {
      return fail(res, 'NOT_FOUND', 'The selected payment account could not be found.', 404);
    }
    handleDbError(res, err, 'Failed to record expense. No changes were confirmed as saved.');
  }
});

router.put('/expenses/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const parsed = expenseSchema.partial().safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid expense ID');
  if (!parsed.success) return failValidation(res, parsed.error);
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

      const oldAmt = num(existing.amount);
      const newAmt = d.amount !== undefined ? d.amount : oldAmt;
      const oldAcctId = existing.accountId ?? null;
      const newAcctId = d.accountId !== undefined ? d.accountId : oldAcctId;

      // Sync linked financial account balances atomically when amount or account changes
      if (oldAcctId === newAcctId) {
        if (newAcctId && oldAmt !== newAmt) {
          await applyAccountDelta(tx, userId, newAcctId, subMoney(oldAmt, newAmt));
        }
      } else {
        if (oldAcctId) await applyAccountDelta(tx, userId, oldAcctId, oldAmt);
        if (newAcctId) await applyAccountDelta(tx, userId, newAcctId, -newAmt);
      }

      const resolvedCat =
        d.categoryId !== undefined || d.categoryName !== undefined
          ? await resolveCategoryId(tx, userId, d.categoryId ?? existing.categoryId, d.categoryName ?? existing.categoryName)
          : null;

      const nextVersion = existing.recordVersion + 1;
      const updates: Record<string, any> = {
        updatedAt: new Date(),
        recordVersion: nextVersion,
        updatedBy: req.user?.email ?? null,
      };
      if (d.title !== undefined) updates.title = d.title;
      if (d.amount !== undefined) updates.amount = moneyStr(d.amount);
      if (resolvedCat) {
        updates.categoryId = resolvedCat.categoryId;
        updates.categoryName = resolvedCat.categoryName;
      }
      if (d.accountId !== undefined) updates.accountId = d.accountId;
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
      await evaluateBudgetAlerts(tx, userId, updated.expenseDate);

      return { kind: 'ok' as const, data: updated };
    });

    if (result.kind === 'not_found') return fail(res, 'NOT_FOUND', 'Expense not found', 404);
    if (result.kind === 'conflict') {
      return fail(res, 'VERSION_CONFLICT', 'This expense was modified in another session. Please review the latest version.', 409, {
        latestRecord: result.latest,
      });
    }
    ok(res, result.data, 'Expense updated and version saved');
  } catch (err: any) {
    if (err?.message === 'ACCOUNT_NOT_FOUND') {
      return fail(res, 'NOT_FOUND', 'The selected payment account could not be found.', 404);
    }
    handleDbError(res, err, 'Failed to update expense');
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
      if (existing.isArchived) return existing;

      if (existing.accountId) {
        await applyAccountDelta(tx, userId, existing.accountId, num(existing.amount));
      }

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
        metadata: { requestId: reqId },
      });
      await recomputeDailySnapshot(tx, userId, existing.expenseDate);
      return row;
    });
    if (!archived) return fail(res, 'NOT_FOUND', 'Expense not found', 404);
    ok(res, archived, 'Expense archived');
  } catch (err) {
    handleDbError(res, err, 'Failed to archive expense');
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
  expectedVersion: z.number().int().positive().optional(),
  reason: z.string().max(300).optional(),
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
    handleDbError(res, err, 'Failed to load income records');
  }
});

router.post('/income', async (req: AuthRequest, res) => {
  const parsed = incomeSchema.safeParse(req.body);
  if (!parsed.success) return failValidation(res, parsed.error);
  const d = parsed.data;
  const idemKey = getIdemKey(req);
  const reqId = res.locals?.requestId ?? crypto.randomUUID();
  try {
    const cached = await findIdempotencyResponse(req.dbUserId!, idemKey, db);
    if (cached) return res.status(cached.responseStatus).json(cached.responseBody);

    const responseBody = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      if (d.status === 'received' && d.accountId) {
        await applyAccountDelta(tx, userId, d.accountId, d.amount);
      }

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
      if (d.status === 'received') {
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

      const [verified] = await tx
        .select()
        .from(incomeRecords)
        .where(and(eq(incomeRecords.id, row.id), eq(incomeRecords.userId, userId)))
        .limit(1);

      const body = {
        success: true,
        data: verified,
        message: 'Income saved and verified',
        savedAt: new Date().toISOString(),
        requestId: reqId,
      };
      await storeIdempotencyResponse(tx, userId, idemKey, 'POST /income', 201, body);
      return body;
    });
    res.status(201).json(responseBody);
  } catch (err: any) {
    if (err?.message === 'ACCOUNT_NOT_FOUND') {
      return fail(res, 'NOT_FOUND', 'The selected deposit account could not be found.', 404);
    }
    handleDbError(res, err, 'Failed to record income');
  }
});

router.put('/income/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const parsed = incomeSchema.partial().safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid income ID');
  if (!parsed.success) return failValidation(res, parsed.error);
  const d = parsed.data;
  const reqId = res.locals?.requestId ?? crypto.randomUUID();
  try {
    const result = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [existing] = await tx
        .select()
        .from(incomeRecords)
        .where(and(eq(incomeRecords.id, id), eq(incomeRecords.userId, userId)))
        .limit(1);
      if (!existing) return { kind: 'not_found' as const };
      if (d.expectedVersion !== undefined && existing.recordVersion !== d.expectedVersion) {
        return { kind: 'conflict' as const, latest: existing };
      }

      const oldPosted = existing.status === 'received' && existing.accountId ? num(existing.amount) : 0;
      const newStatus = d.status ?? existing.status;
      const newAcctId = d.accountId !== undefined ? d.accountId : existing.accountId;
      const newAmt = d.amount !== undefined ? d.amount : num(existing.amount);
      const newPosted = newStatus === 'received' && newAcctId ? newAmt : 0;

      if (existing.accountId && oldPosted > 0 && (existing.accountId !== newAcctId || newPosted === 0)) {
        await applyAccountDelta(tx, userId, existing.accountId, -oldPosted);
      }
      if (newAcctId && newPosted > 0) {
        if (existing.accountId === newAcctId && oldPosted > 0) {
          const diff = subMoney(newPosted, oldPosted);
          if (diff !== 0) await applyAccountDelta(tx, userId, newAcctId, diff);
        } else {
          await applyAccountDelta(tx, userId, newAcctId, newPosted);
        }
      }

      const nextVersion = existing.recordVersion + 1;
      const updates: Record<string, any> = {
        updatedAt: new Date(),
        recordVersion: nextVersion,
        updatedBy: req.user?.email ?? null,
      };
      if (d.recordKind !== undefined) updates.recordKind = d.recordKind;
      if (d.accountId !== undefined) updates.accountId = d.accountId;
      if (d.source !== undefined) updates.source = d.source;
      if (d.amount !== undefined) updates.amount = moneyStr(d.amount);
      if (d.incomeDate !== undefined) updates.incomeDate = d.incomeDate;
      if (d.paymentMethod !== undefined) updates.paymentMethod = d.paymentMethod;
      if (d.status !== undefined) updates.status = d.status;
      if (d.description !== undefined) updates.description = d.description;
      if (d.notes !== undefined) updates.notes = d.notes;

      const [updated] = await tx
        .update(incomeRecords)
        .set(updates)
        .where(and(eq(incomeRecords.id, id), eq(incomeRecords.userId, userId), eq(incomeRecords.recordVersion, existing.recordVersion)))
        .returning();
      if (!updated) return { kind: 'conflict' as const, latest: existing };

      const diff = await recordVersionSnapshot(tx, {
        userId,
        entityType: 'income',
        entityId: id,
        versionNumber: nextVersion,
        actionType: 'UPDATE',
        previousRecord: existing as unknown as Record<string, unknown>,
        newRecord: updated as unknown as Record<string, unknown>,
        transactionDate: updated.incomeDate,
        reason: d.reason ?? null,
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
      });

      await recordAuditLog(tx, {
        userId,
        action: 'UPDATE',
        entityType: updated.recordKind,
        entityId: id,
        summary: `Updated ${updated.recordKind} "${updated.source}" v${nextVersion} (${diff.changedFields.join(', ') || 'no diff'})`,
        metadata: { requestId: reqId, changedFields: diff.changedFields },
      });

      await recomputeDailySnapshot(tx, userId, existing.incomeDate);
      if (updated.incomeDate !== existing.incomeDate) {
        await recomputeDailySnapshot(tx, userId, updated.incomeDate);
      }

      return { kind: 'ok' as const, data: updated };
    });

    if (result.kind === 'not_found') return fail(res, 'NOT_FOUND', 'Income record not found', 404);
    if (result.kind === 'conflict') {
      return fail(res, 'VERSION_CONFLICT', 'This income record was modified elsewhere. Please review the latest version.', 409, {
        latestRecord: result.latest,
      });
    }
    ok(res, result.data, 'Income updated and version saved');
  } catch (err: any) {
    if (err?.message === 'ACCOUNT_NOT_FOUND') {
      return fail(res, 'NOT_FOUND', 'The selected deposit account could not be found.', 404);
    }
    handleDbError(res, err, 'Failed to update income record');
  }
});

router.delete('/income/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid ID');
  const reqId = res.locals?.requestId ?? null;
  try {
    const archived = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [existing] = await tx
        .select()
        .from(incomeRecords)
        .where(and(eq(incomeRecords.id, id), eq(incomeRecords.userId, userId)))
        .limit(1);
      if (!existing) return null;
      if (existing.isArchived) return existing;

      if (existing.status === 'received' && existing.accountId) {
        await applyAccountDelta(tx, userId, existing.accountId, -num(existing.amount));
      }

      const [row] = await tx
        .update(incomeRecords)
        .set({ isArchived: true, recordVersion: existing.recordVersion + 1, updatedAt: new Date(), updatedBy: req.user?.email ?? null })
        .where(and(eq(incomeRecords.id, id), eq(incomeRecords.userId, userId)))
        .returning();

      await recordVersionSnapshot(tx, {
        userId,
        entityType: 'income',
        entityId: id,
        versionNumber: row.recordVersion,
        actionType: 'ARCHIVE',
        previousRecord: existing as unknown as Record<string, unknown>,
        newRecord: row as unknown as Record<string, unknown>,
        transactionDate: existing.incomeDate,
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
      });

      await recordAuditLog(tx, {
        userId,
        action: 'ARCHIVE',
        entityType: existing.recordKind,
        entityId: id,
        summary: `Archived ${existing.recordKind} "${existing.source}"`,
        metadata: { requestId: reqId },
      });
      await recomputeDailySnapshot(tx, userId, existing.incomeDate);
      return row;
    });
    if (!archived) return fail(res, 'NOT_FOUND', 'Record not found', 404);
    ok(res, archived, 'Income record archived');
  } catch (err) {
    handleDbError(res, err, 'Failed to archive income record');
  }
});

// --- Salary ---
const salarySchema = z.object({
  employeeName: z.string().trim().min(1).max(100),
  accountId: z.number().int().positive().nullable().optional(),
  salaryAmount: z.number().positive(),
  bonus: z.number().nonnegative().default(0),
  deduction: z.number().nonnegative().default(0),
  salaryPeriod: z.string().regex(/^\d{4}-\d{2}$/),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  paymentMethod: z.enum(['cash', 'upi', 'bank_transfer', 'card', 'cheque', 'other']).default('bank_transfer'),
  status: z.enum(['paid', 'pending']).default('paid'),
  notes: z.string().max(600).optional().nullable(),
  expectedVersion: z.number().int().positive().optional(),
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
    handleDbError(res, err, 'Failed to load salary records');
  }
});

router.post('/salary', async (req: AuthRequest, res) => {
  const parsed = salarySchema.safeParse(req.body);
  if (!parsed.success) return failValidation(res, parsed.error);
  const d = parsed.data;
  const netSalary = Math.max(0, subMoney(addMoney(d.salaryAmount, d.bonus), d.deduction));
  const idemKey = getIdemKey(req);
  const reqId = res.locals?.requestId ?? crypto.randomUUID();
  try {
    const cached = await findIdempotencyResponse(req.dbUserId!, idemKey, db);
    if (cached) return res.status(cached.responseStatus).json(cached.responseBody);

    const body = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      if (d.status === 'paid' && d.accountId) {
        await applyAccountDelta(tx, userId, d.accountId, -netSalary);
      }

      const [row] = await tx
        .insert(salaryRecords)
        .values({
          userId,
          employeeName: d.employeeName,
          accountId: d.accountId ?? null,
          salaryAmount: moneyStr(d.salaryAmount),
          bonus: moneyStr(d.bonus),
          deduction: moneyStr(d.deduction),
          netSalary: moneyStr(netSalary),
          salaryPeriod: d.salaryPeriod,
          paymentDate: d.paymentDate,
          paymentMethod: d.paymentMethod,
          status: d.status,
          notes: d.notes ?? null,
          recordVersion: 1,
          updatedBy: req.user?.email ?? null,
        })
        .returning();

      let ledgerTxnId: number | null = null;
      if (d.status === 'paid') {
        const txn = await recordLedgerTransaction(tx, {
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
            { account: d.accountId ? `acct:${d.accountId}` : 'cash', entryType: 'credit', amount: netSalary },
          ],
        });
        ledgerTxnId = txn.id;
        await recomputeDailySnapshot(tx, userId, d.paymentDate);
      }

      await recordVersionSnapshot(tx, {
        userId,
        entityType: 'salary',
        entityId: row.id,
        versionNumber: 1,
        actionType: 'CREATE',
        newRecord: row as unknown as Record<string, unknown>,
        transactionDate: d.paymentDate,
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
        relatedTxnId: ledgerTxnId,
      });

      await recordAuditLog(tx, {
        userId,
        action: 'CREATE',
        entityType: 'salary',
        entityId: row.id,
        summary: `Recorded ${d.status} salary for ${d.employeeName}: ${moneyStr(netSalary)}`,
        metadata: { requestId: reqId, ledgerTxnId },
      });

      const resp = {
        success: true,
        data: row,
        message: 'Salary record saved and verified',
        savedAt: new Date().toISOString(),
        requestId: reqId,
      };
      await storeIdempotencyResponse(tx, userId, idemKey, 'POST /salary', 201, resp);
      return resp;
    });
    res.status(201).json(body);
  } catch (err: any) {
    if (err?.message === 'ACCOUNT_NOT_FOUND') {
      return fail(res, 'NOT_FOUND', 'The selected payment account could not be found.', 404);
    }
    handleDbError(res, err, 'Failed to record salary');
  }
});

router.put('/salary/:id/mark-paid', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid ID');
  const reqId = res.locals?.requestId ?? null;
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
      const net = num(existing.netSalary);
      if (existing.accountId) {
        await applyAccountDelta(tx, userId, existing.accountId, -net);
      }

      const [row] = await tx
        .update(salaryRecords)
        .set({ status: 'paid', paymentDate: payDate, recordVersion: existing.recordVersion + 1, updatedAt: new Date(), updatedBy: req.user?.email ?? null })
        .where(and(eq(salaryRecords.id, id), eq(salaryRecords.userId, userId)))
        .returning();

      const txn = await recordLedgerTransaction(tx, {
        userId,
        txnDate: payDate,
        txnType: 'salary',
        direction: 'out',
        amount: net,
        category: 'Salary',
        counterparty: row.employeeName,
        description: `Salary paid to ${row.employeeName} (${row.salaryPeriod})`,
        paymentMethod: row.paymentMethod,
        sourceTable: 'salary_records',
        sourceId: row.id,
        entries: [
          { account: 'salary', entryType: 'debit', amount: net },
          { account: existing.accountId ? `acct:${existing.accountId}` : 'cash', entryType: 'credit', amount: net },
        ],
      });

      await recordVersionSnapshot(tx, {
        userId,
        entityType: 'salary',
        entityId: row.id,
        versionNumber: row.recordVersion,
        actionType: 'UPDATE',
        previousRecord: existing as unknown as Record<string, unknown>,
        newRecord: row as unknown as Record<string, unknown>,
        transactionDate: payDate,
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
        relatedTxnId: txn.id,
      });

      await recordAuditLog(tx, {
        userId,
        action: 'UPDATE',
        entityType: 'salary',
        entityId: row.id,
        summary: `Marked salary paid for ${row.employeeName} (${moneyStr(net)})`,
        metadata: { requestId: reqId, ledgerTxnId: txn.id },
      });

      await recomputeDailySnapshot(tx, userId, payDate);
      return row;
    });
    if (!updated) return fail(res, 'NOT_FOUND', 'Salary record not found', 404);
    ok(res, updated, 'Salary marked paid');
  } catch (err) {
    handleDbError(res, err, 'Failed to update salary status');
  }
});

router.delete('/salary/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid ID');
  const reqId = res.locals?.requestId ?? null;
  try {
    const archived = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [existing] = await tx
        .select()
        .from(salaryRecords)
        .where(and(eq(salaryRecords.id, id), eq(salaryRecords.userId, userId)))
        .limit(1);
      if (!existing) return null;
      if (existing.isArchived) return existing;

      if (existing.status === 'paid' && existing.accountId) {
        await applyAccountDelta(tx, userId, existing.accountId, num(existing.netSalary));
      }

      const [row] = await tx
        .update(salaryRecords)
        .set({ isArchived: true, recordVersion: existing.recordVersion + 1, updatedAt: new Date(), updatedBy: req.user?.email ?? null })
        .where(and(eq(salaryRecords.id, id), eq(salaryRecords.userId, userId)))
        .returning();

      await recordAuditLog(tx, {
        userId,
        action: 'ARCHIVE',
        entityType: 'salary',
        entityId: id,
        summary: `Archived salary record for "${existing.employeeName}"`,
        metadata: { requestId: reqId },
      });
      await recomputeDailySnapshot(tx, userId, existing.paymentDate);
      return row;
    });
    if (!archived) return fail(res, 'NOT_FOUND', 'Salary record not found', 404);
    ok(res, { id }, 'Salary record archived');
  } catch (err) {
    handleDbError(res, err, 'Failed to archive salary record');
  }
});

export default router;
