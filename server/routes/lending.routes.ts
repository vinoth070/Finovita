import crypto from 'crypto';
import { Router } from 'express';
import { and, asc, desc, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../src/db/index.ts';
import {
  auditLogs,
  borrowingAccounts,
  customers,
  idempotencyRecords,
  interestConfigurations,
  lendingAccounts,
  paymentAllocations,
  paymentSchedules,
  payments,
  recordVersions,
  transactions,
} from '../../src/db/schema.ts';
import { requireAuth, type AuthRequest } from '../../src/middleware/auth.ts';
import { calculateInterest, normalizeFrequency } from '../services/interest.service.ts';
import {
  computeCalendarStatus,
  computeMissedCarryover,
  generateScheduleRows,
  validateCustomSchedule,
} from '../services/schedule.service.ts';
import {
  findIdempotencyResponse,
  recomputeDailySnapshot,
  recordAuditLog,
  recordLedgerTransaction,
  recordVersionSnapshot,
  storeIdempotencyResponse,
} from '../services/ledger.service.ts';
import { addMoney, fromPaise, moneyStr, num, safePercent, subMoney, toPaise } from '../utils/money.ts';
import { addPeriod, calendarDaysDiff, todayInTimezone } from '../utils/dates.ts';
import { fail, failValidation, getIdemKey, handleDbError, ok } from '../utils/http.ts';

const router = Router();
router.use(requireAuth);

const interestMethodEnum = z.enum([
  'none',
  'fixed_total_return',
  'fixed',
  'percentage',
  'simple',
  'compound',
  'flat',
  'reducing_balance',
]);
const ratePeriodEnum = z.enum(['daily', 'weekly', 'monthly', 'annual', 'total']);
const durationUnitEnum = z.enum(['days', 'weeks', 'months', 'years']);
const frequencyEnum = z.enum(['daily', 'weekly', 'monthly', 'yearly', 'annual', 'custom']);
const loanStatusEnum = z.enum([
  'active',
  'inactive',
  'partially_repaid',
  'completed',
  'cancelled',
  'archived',
]);

const customScheduleRowSchema = z.object({
  installmentNumber: z.number().int().positive().optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amount: z.number().nonnegative(),
  principal: z.number().nonnegative().optional(),
  interest: z.number().nonnegative().optional(),
  notes: z.string().max(300).optional(),
});

// --- Interest & Repayment Calculator Preview ---
const interestPreviewSchema = z.object({
  principal: z.number().positive(),
  hasInterest: z.boolean().optional(),
  method: interestMethodEnum.default('simple'),
  rate: z.number().nonnegative().default(0),
  ratePeriod: ratePeriodEnum.default('monthly'),
  compoundingFrequency: z.enum(['daily', 'weekly', 'monthly', 'quarterly', 'annual']).optional(),
  calculationBasis: z.enum(['30_360', 'actual_365', 'exact_periods']).optional(),
  fixedInterestAmount: z.number().nonnegative().optional(),
  totalExpectedRepayment: z.number().nonnegative().optional(),
  durationPeriods: z.number().int().positive().max(600),
  durationUnit: durationUnitEnum,
  collectionFrequency: frequencyEnum,
  installmentCount: z.number().int().positive().max(600).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  customIntervalDays: z.number().int().positive().max(3650).optional().nullable(),
});

router.post('/interest/preview', (req, res) => {
  const parsed = interestPreviewSchema.safeParse(req.body);
  if (!parsed.success) return failValidation(res, parsed.error);
  const result = calculateInterest(parsed.data);
  ok(res, result);
});

// --- Customers ---
const customerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(30).optional().nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  email: z.string().trim().max(120).optional().nullable(),
  notes: z.string().max(600).optional().nullable(),
});

router.get('/customers', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const includeArchived = req.query.archived === 'true';
    const [custRows, lendingRows, schedRows] = await Promise.all([
      db
        .select()
        .from(customers)
        .where(and(eq(customers.userId, userId), eq(customers.isArchived, includeArchived)))
        .orderBy(asc(customers.name)),
      db.select().from(lendingAccounts).where(and(eq(lendingAccounts.userId, userId), eq(lendingAccounts.isArchived, false))),
      db.select().from(paymentSchedules).where(eq(paymentSchedules.userId, userId)),
    ]);

    const today = todayInTimezone();
    const enriched = custRows.map((c) => {
      const loans = lendingRows.filter((l) => l.customerId === c.id);
      const principalGiven = loans.reduce((a, l) => addMoney(a, num(l.principalAmount)), 0);
      const totalRepaymentTarget = loans.reduce((a, l) => addMoney(a, num(l.totalRepaymentTarget)), 0);
      const totalReceived = loans.reduce((a, l) => addMoney(a, num(l.totalReceived)), 0);
      const outstandingPrincipal = loans.reduce((a, l) => addMoney(a, num(l.outstandingPrincipal)), 0);
      const outstandingInterest = loans.reduce((a, l) => addMoney(a, num(l.outstandingInterest)), 0);
      const remainingTotal = addMoney(outstandingPrincipal, outstandingInterest);
      const custScheds = schedRows.filter(
        (s) =>
          s.customerId === c.id &&
          s.lendingAccountId !== null &&
          !['paid', 'waived', 'skipped', 'cancelled'].includes(s.status)
      );
      custScheds.sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));
      const nextDueDate = custScheds[0]?.scheduledDate ?? null;
      const isOverdue = nextDueDate !== null && nextDueDate < today && remainingTotal > 0;
      const completionPercent = safePercent(totalReceived, totalRepaymentTarget);
      const primaryFrequency = loans[0]?.collectionFrequency ?? null;

      return {
        ...c,
        loanCount: loans.length,
        principalGiven,
        totalRepaymentTarget,
        totalReceived,
        outstandingPrincipal,
        outstandingInterest,
        remainingTotal,
        nextDueDate,
        isOverdue,
        completionPercent,
        paymentFrequency: primaryFrequency,
      };
    });

    ok(res, enriched);
  } catch (err) {
    console.error('GET /customers failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load customers', 500);
  }
});

router.get('/customers/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid customer ID');
  try {
    const userId = req.dbUserId!;
    const [cust] = await db
      .select()
      .from(customers)
      .where(and(eq(customers.id, id), eq(customers.userId, userId)))
      .limit(1);
    if (!cust) return fail(res, 'NOT_FOUND', 'Customer not found', 404);

    const [loans, configs, custPayments, schedules] = await Promise.all([
      db.select().from(lendingAccounts).where(and(eq(lendingAccounts.customerId, id), eq(lendingAccounts.userId, userId))).orderBy(desc(lendingAccounts.id)),
      db.select().from(interestConfigurations).where(eq(interestConfigurations.userId, userId)),
      db.select().from(payments).where(and(eq(payments.customerId, id), eq(payments.userId, userId))).orderBy(desc(payments.paymentDate), desc(payments.id)),
      db.select().from(paymentSchedules).where(and(eq(paymentSchedules.customerId, id), eq(paymentSchedules.userId, userId))).orderBy(asc(paymentSchedules.scheduledDate)),
    ]);

    const configMap = new Map(configs.map((cfg) => [cfg.id, cfg]));
    const loansWithConfig = loans.map((l) => {
      const loanScheds = schedules.filter((s) => s.lendingAccountId === l.id);
      return {
        ...l,
        interestConfig: configMap.get(l.interestConfigId) ?? null,
        carryover: computeMissedCarryover(loanScheds),
        completionPercent: safePercent(num(l.totalReceived), num(l.totalRepaymentTarget)),
      };
    });

    ok(res, {
      customer: cust,
      loans: loansWithConfig,
      payments: custPayments,
      schedules,
    });
  } catch (err) {
    console.error('GET /customers/:id failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load customer profile', 500);
  }
});

router.post('/customers', async (req: AuthRequest, res) => {
  const parsed = customerSchema.safeParse(req.body);
  if (!parsed.success) return failValidation(res, parsed.error);
  const idemKey = getIdemKey(req);
  try {
    const cached = await findIdempotencyResponse(req.dbUserId!, idemKey, db);
    if (cached) return res.status(cached.responseStatus).json(cached.responseBody);

    const body = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(customers)
        .values({ userId: req.dbUserId!, ...parsed.data })
        .returning();
      await recordAuditLog(tx, {
        userId: req.dbUserId!,
        action: 'CREATE',
        entityType: 'customer',
        entityId: created.id,
        summary: `Created customer "${created.name}"`,
        metadata: { requestId: res.locals?.requestId ?? null },
      });
      const resp = {
        success: true,
        data: created,
        message: 'Customer created',
        savedAt: new Date().toISOString(),
        requestId: res.locals?.requestId ?? null,
      };
      await storeIdempotencyResponse(tx, req.dbUserId!, idemKey, 'POST /customers', 201, resp);
      return resp;
    });
    res.status(201).json(body);
  } catch (err) {
    handleDbError(res, err, 'Failed to create customer');
  }
});

router.put('/customers/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const parsed = customerSchema.partial().safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !parsed.success) return fail(res, 'VALIDATION_ERROR', 'Invalid customer update');
  try {
    const [updated] = await db
      .update(customers)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(and(eq(customers.id, id), eq(customers.userId, req.dbUserId!)))
      .returning();
    if (!updated) return fail(res, 'NOT_FOUND', 'Customer not found', 404);
    ok(res, updated, 'Customer updated');
  } catch (err) {
    console.error('PUT /customers/:id failed:', err);
    fail(res, 'DB_ERROR', 'Failed to update customer', 500);
  }
});

router.delete('/customers/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid ID');
  try {
    const [archived] = await db
      .update(customers)
      .set({ isArchived: true, updatedAt: new Date() })
      .where(and(eq(customers.id, id), eq(customers.userId, req.dbUserId!)))
      .returning();
    if (!archived) return fail(res, 'NOT_FOUND', 'Customer not found', 404);
    await recordAuditLog(db, {
      userId: req.dbUserId!,
      action: 'archive',
      entityType: 'customer',
      entityId: id,
      summary: `Archived customer "${archived.name}" (payment history preserved)`,
    });
    ok(res, archived, 'Customer archived');
  } catch (err) {
    console.error('DELETE /customers/:id failed:', err);
    fail(res, 'DB_ERROR', 'Failed to archive customer', 500);
  }
});

// Helper: compute truthful display status while respecting explicit inactive / cancelled / archived states
function deriveLoanDisplayStatus(
  loan: typeof lendingAccounts.$inferSelect,
  missedCount: number
): string {
  if (loan.isArchived || loan.status === 'archived') return 'archived';
  if (loan.status === 'cancelled') return 'cancelled';
  if (!loan.isActive || loan.status === 'inactive') return 'inactive';
  const remainingTotal = addMoney(num(loan.outstandingPrincipal), num(loan.outstandingInterest));
  if (remainingTotal <= 0.01) return 'completed';
  if (missedCount > 0) return 'overdue';
  if (num(loan.totalReceived) > 0) return 'partially_repaid';
  return 'active';
}

// --- Lending ---
const lendingSchema = z.object({
  customerId: z.number().int().positive().optional(),
  newCustomerName: z.string().trim().min(1).max(120).optional(),
  newCustomerPhone: z.string().trim().max(30).optional().nullable(),
  newCustomerAddress: z.string().trim().max(300).optional().nullable(),
  principalAmount: z.number().positive(),
  requestedAmount: z.number().positive().optional().nullable(),
  totalExpectedRepayment: z.number().positive().optional(),
  hasInterest: z.boolean().default(true),
  lendingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  interestMethod: interestMethodEnum.default('simple'),
  interestRate: z.number().nonnegative().default(0),
  interestRatePeriod: ratePeriodEnum.default('monthly'),
  compoundingFrequency: z.enum(['daily', 'weekly', 'monthly', 'quarterly', 'annual']).default('monthly'),
  calculationBasis: z.enum(['30_360', 'actual_365', 'exact_periods']).default('30_360'),
  fixedInterestAmount: z.number().nonnegative().optional(),
  durationPeriods: z.number().int().positive().max(600).default(12),
  durationUnit: durationUnitEnum.default('months'),
  repaymentMethod: z.enum(['installment', 'lump_sum', 'interest_only']).default('installment'),
  collectionFrequency: frequencyEnum.default('monthly'),
  customIntervalDays: z.number().int().positive().max(3650).optional().nullable(),
  repaymentStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  installmentCount: z.number().int().positive().max(600).optional(),
  customSchedule: z.array(customScheduleRowSchema).optional(),
  paymentMethod: z.enum(['cash', 'upi', 'bank_transfer', 'card', 'cheque', 'other']).default('cash'),
  notes: z.string().max(600).optional().nullable(),
  isActive: z.boolean().optional(),
});

// Authoritative Lending Analytics Summary (MUST be registered BEFORE /lending/:id)
router.get('/lending/analytics/summary', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const today = todayInTimezone();
    const weekAgo = addPeriod(today, 'daily', -6);
    const currentMonthStart = `${today.slice(0, 7)}-01`;
    const currentYearStart = `${today.slice(0, 4)}-01-01`;

    const [allLoans, scheds, payRows, custs] = await Promise.all([
      db.select().from(lendingAccounts).where(eq(lendingAccounts.userId, userId)),
      db.select().from(paymentSchedules).where(eq(paymentSchedules.userId, userId)),
      db
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.userId, userId),
            eq(payments.direction, 'received'),
            eq(payments.isReversed, false)
          )
        ),
      db.select({ id: customers.id, name: customers.name }).from(customers).where(eq(customers.userId, userId)),
    ]);

    const custMap = new Map(custs.map((c) => [c.id, c.name]));
    const activeLoansList = allLoans.filter((l) => !l.isArchived);
    const archivedCount = allLoans.length - activeLoansList.length;

    let totalActualDisbursed = 0;
    let totalExpectedRepayment = 0;
    let totalExpectedProfit = 0;
    let totalReceived = 0;
    let totalPrincipalRepaid = 0;
    let actualReceivedProfit = 0;
    let totalOutstanding = 0;
    let totalAdvanceCredit = 0;

    let activeCount = 0;
    let inactiveCount = 0;
    let completedCount = 0;
    let cancelledCount = 0;
    let overdueLoansCount = 0;
    let overdueInstallmentsCount = 0;

    const liveLoanIds = new Set(activeLoansList.map((l) => l.id));

    for (const loan of activeLoansList) {
      if (loan.status === 'cancelled') {
        cancelledCount += 1;
        continue;
      }
      const loanScheds = scheds.filter((s) => s.lendingAccountId === loan.id);
      const co = computeMissedCarryover(loanScheds, 'Asia/Kolkata');
      const disp = deriveLoanDisplayStatus(loan, co.missedCount);

      totalActualDisbursed = addMoney(totalActualDisbursed, num(loan.principalAmount));
      totalExpectedRepayment = addMoney(totalExpectedRepayment, num(loan.totalRepaymentTarget));
      totalExpectedProfit = addMoney(totalExpectedProfit, num(loan.totalInterestTarget));
      totalReceived = addMoney(totalReceived, num(loan.totalReceived));
      totalPrincipalRepaid = addMoney(totalPrincipalRepaid, num(loan.principalRepaid));
      // Received profit is strictly tracked from actually collected interest/profit — never conflated with expected profit
      actualReceivedProfit = addMoney(actualReceivedProfit, num(loan.interestCollected));
      totalOutstanding = addMoney(
        totalOutstanding,
        addMoney(num(loan.outstandingPrincipal), num(loan.outstandingInterest))
      );
      totalAdvanceCredit = addMoney(totalAdvanceCredit, num(loan.advanceCredit));

      if (disp === 'completed') completedCount += 1;
      else if (disp === 'inactive') inactiveCount += 1;
      else {
        activeCount += 1;
        if (co.missedCount > 0) {
          overdueLoansCount += 1;
          overdueInstallmentsCount += co.missedCount;
        }
      }
    }

    const lendingPayments = payRows.filter((p) => p.lendingAccountId !== null && liveLoanIds.has(p.lendingAccountId));
    const daily = lendingPayments
      .filter((p) => p.paymentDate === today)
      .reduce((a, p) => addMoney(a, num(p.amount)), 0);
    const weekly = lendingPayments
      .filter((p) => p.paymentDate >= weekAgo && p.paymentDate <= today)
      .reduce((a, p) => addMoney(a, num(p.amount)), 0);
    const monthly = lendingPayments
      .filter((p) => p.paymentDate >= currentMonthStart && p.paymentDate <= today)
      .reduce((a, p) => addMoney(a, num(p.amount)), 0);
    const yearly = lendingPayments
      .filter((p) => p.paymentDate >= currentYearStart && p.paymentDate <= today)
      .reduce((a, p) => addMoney(a, num(p.amount)), 0);

    const loanById = new Map(activeLoansList.map((l) => [l.id, l]));
    const upcomingCollections = scheds
      .filter((s) => {
        if (!s.lendingAccountId || !loanById.has(s.lendingAccountId)) return false;
        const loan = loanById.get(s.lendingAccountId)!;
        if (loan.status === 'cancelled' || !loan.isActive) return false;
        const calStatus = computeCalendarStatus(s, today);
        return calStatus === 'upcoming' || calStatus === 'due_today' || calStatus === 'rescheduled' || calStatus === 'partially_paid';
      })
      .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate))
      .slice(0, 10)
      .map((s) => {
        const loan = loanById.get(s.lendingAccountId!)!;
        return {
          scheduleId: s.id,
          lendingAccountId: loan.id,
          accountCode: loan.accountCode,
          customerName: custMap.get(loan.customerId) ?? 'Customer',
          installmentNumber: s.installmentNumber,
          scheduledDate: s.scheduledDate,
          scheduledAmount: num(s.scheduledAmount),
          actualPaidAmount: num(s.actualPaidAmount),
          remainingAmount: Math.max(0, subMoney(num(s.scheduledAmount), num(s.actualPaidAmount))),
          calendarStatus: computeCalendarStatus(s, today),
        };
      });

    ok(res, {
      today,
      totalActualDisbursed,
      totalExpectedRepayment,
      totalExpectedProfit,
      totalReceived,
      totalPrincipalRepaid,
      actualReceivedProfit,
      totalOutstanding,
      totalAdvanceCredit,
      totalLoansCount: activeLoansList.length,
      activeCount,
      inactiveCount,
      completedCount,
      cancelledCount,
      archivedCount,
      overdueLoansCount,
      overdueInstallmentsCount,
      collectionRatePercent: safePercent(totalReceived, totalExpectedRepayment),
      collections: {
        daily,
        weekly,
        monthly,
        yearly,
      },
      upcomingCollections,
    });
  } catch (err) {
    console.error('GET /lending/analytics/summary failed:', err);
    fail(res, 'DB_ERROR', 'Failed to compute lending analytics summary', 500);
  }
});

router.get('/lending', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const includeArchived = req.query.includeArchived === 'true';
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : '';

    const loansQuery = includeArchived
      ? db.select().from(lendingAccounts).where(eq(lendingAccounts.userId, userId))
      : db.select().from(lendingAccounts).where(and(eq(lendingAccounts.userId, userId), eq(lendingAccounts.isArchived, false)));

    const [loans, custs, configs, scheds] = await Promise.all([
      loansQuery.orderBy(desc(lendingAccounts.lendingDate), desc(lendingAccounts.id)),
      db.select().from(customers).where(eq(customers.userId, userId)),
      db.select().from(interestConfigurations).where(eq(interestConfigurations.userId, userId)),
      db.select().from(paymentSchedules).where(eq(paymentSchedules.userId, userId)),
    ]);

    const custMap = new Map(custs.map((c) => [c.id, c]));
    const cfgMap = new Map(configs.map((cfg) => [cfg.id, cfg]));
    const today = todayInTimezone();

    let rows = loans.map((l) => {
      const loanScheds = scheds
        .filter((s) => s.lendingAccountId === l.id)
        .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate) || a.installmentNumber - b.installmentNumber);
      const pendingScheds = loanScheds.filter((s) => !['paid', 'waived', 'skipped', 'cancelled'].includes(s.status));
      const paidScheds = loanScheds.filter((s) => s.status === 'paid');
      const nextDueDate = pendingScheds[0]?.scheduledDate ?? null;
      const carryover = computeMissedCarryover(loanScheds);
      const remainingTotal = addMoney(num(l.outstandingPrincipal), num(l.outstandingInterest));
      const displayStatus = deriveLoanDisplayStatus(l, carryover.missedCount);

      return {
        ...l,
        rawStatus: l.status,
        status: displayStatus,
        customerName: custMap.get(l.customerId)?.name ?? 'Unknown',
        customerPhone: custMap.get(l.customerId)?.phone ?? null,
        interestConfig: cfgMap.get(l.interestConfigId) ?? null,
        fixedProfit: num(l.totalInterestTarget),
        receivedProfit: num(l.interestCollected),
        advanceCredit: num(l.advanceCredit),
        remainingTotal,
        completionPercent: safePercent(num(l.totalReceived), num(l.totalRepaymentTarget)),
        nextDueDate,
        daysRemaining: nextDueDate ? calendarDaysDiff(today, nextDueDate) : null,
        remainingInstallments: pendingScheds.length,
        paidInstallments: paidScheds.length,
        overdueInstallments: carryover.missedCount,
        carryover,
      };
    });

    if (statusFilter && statusFilter !== 'all') {
      if (statusFilter === 'active') {
        rows = rows.filter((r) => ['active', 'partially_repaid', 'overdue'].includes(r.status) && !r.isArchived);
      } else {
        rows = rows.filter((r) => r.status === statusFilter);
      }
    }

    ok(res, rows);
  } catch (err) {
    console.error('GET /lending failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load lending accounts', 500);
  }
});

// Full Lending Dossier (schedules, payments, versions, audit trail)
router.get('/lending/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid lending ID');
  try {
    const userId = req.dbUserId!;
    const today = todayInTimezone();
    const [loan] = await db
      .select()
      .from(lendingAccounts)
      .where(and(eq(lendingAccounts.id, id), eq(lendingAccounts.userId, userId)))
      .limit(1);
    if (!loan) return fail(res, 'NOT_FOUND', 'Lending account not found', 404);

    const [[cust], [cfg], scheds, loanPayments, versions, logs] = await Promise.all([
      db.select().from(customers).where(and(eq(customers.id, loan.customerId), eq(customers.userId, userId))).limit(1),
      db.select().from(interestConfigurations).where(and(eq(interestConfigurations.id, loan.interestConfigId), eq(interestConfigurations.userId, userId))).limit(1),
      db
        .select()
        .from(paymentSchedules)
        .where(and(eq(paymentSchedules.lendingAccountId, id), eq(paymentSchedules.userId, userId)))
        .orderBy(asc(paymentSchedules.installmentNumber)),
      db
        .select()
        .from(payments)
        .where(and(eq(payments.lendingAccountId, id), eq(payments.userId, userId)))
        .orderBy(desc(payments.paymentDate), desc(payments.id)),
      db
        .select()
        .from(recordVersions)
        .where(and(eq(recordVersions.userId, userId), eq(recordVersions.entityType, 'lending'), eq(recordVersions.entityId, id)))
        .orderBy(desc(recordVersions.versionNumber), desc(recordVersions.id)),
      db
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.userId, userId), eq(auditLogs.entityType, 'lending'), eq(auditLogs.entityId, id)))
        .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id)),
    ]);

    const carryover = computeMissedCarryover(scheds);
    const enrichedSchedules = scheds.map((s) => ({
      ...s,
      remainingAmount: Math.max(0, subMoney(num(s.scheduledAmount), num(s.actualPaidAmount))),
      calendarStatus: computeCalendarStatus(s, today),
    }));

    ok(res, {
      loan: {
        ...loan,
        rawStatus: loan.status,
        status: deriveLoanDisplayStatus(loan, carryover.missedCount),
        remainingTotal: addMoney(num(loan.outstandingPrincipal), num(loan.outstandingInterest)),
        fixedProfit: num(loan.totalInterestTarget),
        receivedProfit: num(loan.interestCollected),
        advanceCredit: num(loan.advanceCredit),
        completionPercent: safePercent(num(loan.totalReceived), num(loan.totalRepaymentTarget)),
        carryover,
      },
      customer: cust ?? null,
      interestConfig: cfg ?? null,
      schedules: enrichedSchedules,
      payments: loanPayments,
      recordVersions: versions,
      auditLogs: logs,
    });
  } catch (err) {
    console.error('GET /lending/:id failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load lending dossier', 500);
  }
});

router.post('/lending', async (req: AuthRequest, res) => {
  const parsed = lendingSchema.safeParse(req.body);
  if (!parsed.success) return failValidation(res, parsed.error);
  const d = parsed.data;
  if (!d.customerId && !d.newCustomerName) {
    return fail(res, 'VALIDATION_ERROR', 'Select an existing customer or enter a new customer name');
  }
  const idemKey = getIdemKey(req);
  const reqId = res.locals?.requestId ?? null;

  try {
    const cached = await findIdempotencyResponse(req.dbUserId!, idemKey, db);
    if (cached) return res.status(cached.responseStatus).json(cached.responseBody);

    const responseBody = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      let customerId = d.customerId;
      let customerName = '';

      if (!customerId && d.newCustomerName) {
        const [newCust] = await tx
          .insert(customers)
          .values({
            userId,
            name: d.newCustomerName,
            phone: d.newCustomerPhone ?? null,
            address: d.newCustomerAddress ?? null,
          })
          .returning();
        customerId = newCust.id;
        customerName = newCust.name;
      } else {
        const [found] = await tx
          .select()
          .from(customers)
          .where(and(eq(customers.id, customerId!), eq(customers.userId, userId)))
          .limit(1);
        if (!found) throw new Error('CUSTOMER_NOT_FOUND');
        customerName = found.name;
      }

      const hasCustomRows = Array.isArray(d.customSchedule) && d.customSchedule.length > 0;
      const instCount = hasCustomRows
        ? d.customSchedule!.length
        : d.repaymentMethod === 'lump_sum'
          ? 1
          : d.installmentCount || d.durationPeriods;

      const normalizedFreq = normalizeFrequency(d.collectionFrequency);
      const effectiveMethod = d.hasInterest ? d.interestMethod : 'none';

      const calc = calculateInterest({
        principal: d.principalAmount,
        hasInterest: d.hasInterest,
        method: effectiveMethod,
        rate: d.hasInterest ? d.interestRate : 0,
        ratePeriod: d.interestRatePeriod,
        compoundingFrequency: d.compoundingFrequency,
        calculationBasis: d.calculationBasis,
        fixedInterestAmount: d.fixedInterestAmount,
        totalExpectedRepayment: d.totalExpectedRepayment,
        durationPeriods: d.durationPeriods,
        durationUnit: d.durationUnit,
        collectionFrequency: normalizedFreq,
        installmentCount: instCount,
        startDate: d.repaymentStartDate,
        customIntervalDays: d.customIntervalDays,
      });

      let scheduleRows = generateScheduleRows(
        d.repaymentStartDate,
        normalizedFreq,
        calc.scheduleBreakdown,
        d.customIntervalDays
      );

      if (hasCustomRows) {
        const validated = validateCustomSchedule(
          calc.totalRepayment,
          calc.principal,
          d.customSchedule!
        );
        if (!validated.ok) {
          throw new Error(`CUSTOM_SCHEDULE_INVALID:${validated.error}`);
        }
        scheduleRows = validated.rows;
      }

      const [cfg] = await tx
        .insert(interestConfigurations)
        .values({
          userId,
          method: effectiveMethod,
          hasInterest: d.hasInterest,
          rate: String(d.hasInterest ? d.interestRate : 0),
          ratePeriod: d.interestRatePeriod,
          compoundingFrequency: d.compoundingFrequency,
          calculationBasis: d.calculationBasis,
          fixedInterestAmount:
            d.fixedInterestAmount !== undefined
              ? moneyStr(d.fixedInterestAmount)
              : effectiveMethod === 'fixed_total_return'
                ? moneyStr(calc.totalInterest)
                : null,
          targetTotalRepayment: moneyStr(calc.totalRepayment),
          durationPeriods: d.durationPeriods,
          durationUnit: d.durationUnit,
        })
        .returning();

      const expectedCompletionDate =
        scheduleRows[scheduleRows.length - 1]?.scheduledDate ??
        addPeriod(d.repaymentStartDate, normalizedFreq, Math.max(0, instCount - 1), d.customIntervalDays);
      const accountCode = `LND-${d.lendingDate.replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const isActive = d.isActive !== false;

      const [loan] = await tx
        .insert(lendingAccounts)
        .values({
          userId,
          customerId: customerId!,
          interestConfigId: cfg.id,
          accountCode,
          principalAmount: moneyStr(calc.principal),
          requestedAmount: d.requestedAmount ? moneyStr(d.requestedAmount) : moneyStr(calc.principal),
          totalInterestTarget: moneyStr(calc.totalInterest),
          totalRepaymentTarget: moneyStr(calc.totalRepayment),
          outstandingPrincipal: moneyStr(calc.principal),
          outstandingInterest: moneyStr(calc.totalInterest),
          advanceCredit: '0.00',
          lendingDate: d.lendingDate,
          repaymentMethod: d.repaymentMethod,
          collectionFrequency: normalizedFreq,
          customIntervalDays: d.customIntervalDays ?? null,
          durationPeriods: d.durationPeriods,
          durationUnit: d.durationUnit,
          hasInterest: d.hasInterest,
          isActive,
          repaymentStartDate: d.repaymentStartDate,
          expectedCompletionDate,
          installmentAmount: scheduleRows[0]?.scheduledAmount ?? moneyStr(calc.installmentAmount),
          installmentCount: scheduleRows.length,
          status: isActive ? 'active' : 'inactive',
          notes: d.notes ?? null,
          updatedBy: req.user?.email ?? null,
        })
        .returning();

      if (scheduleRows.length > 0) {
        await tx.insert(paymentSchedules).values(
          scheduleRows.map((s) => ({
            userId,
            lendingAccountId: loan.id,
            customerId: customerId!,
            installmentNumber: s.installmentNumber,
            scheduledDate: s.scheduledDate,
            scheduledPrincipal: s.scheduledPrincipal,
            scheduledInterest: s.scheduledInterest,
            scheduledAmount: s.scheduledAmount,
            status: s.status,
          }))
        );
      }

      await recordLedgerTransaction(tx, {
        userId,
        txnDate: d.lendingDate,
        txnType: 'lending_disbursement',
        direction: 'out',
        amount: d.principalAmount,
        category: 'Lending',
        counterparty: customerName,
        description: `Disbursed loan ${accountCode} to ${customerName} (${d.hasInterest ? `${d.interestRate}% ${d.interestRatePeriod} ${effectiveMethod}` : 'No interest / Fixed total return'})`,
        paymentMethod: d.paymentMethod,
        reference: accountCode,
        sourceTable: 'lending_accounts',
        sourceId: loan.id,
        entries: [
          { account: 'receivable', entryType: 'debit', amount: d.principalAmount },
          { account: 'cash', entryType: 'credit', amount: d.principalAmount },
        ],
      });

      await recordVersionSnapshot(tx, {
        userId,
        entityType: 'lending',
        entityId: loan.id,
        versionNumber: 1,
        actionType: 'CREATE',
        newRecord: loan as unknown as Record<string, unknown>,
        transactionDate: d.lendingDate,
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
      });

      await recordAuditLog(tx, {
        userId,
        action: 'CREATE',
        entityType: 'lending',
        entityId: loan.id,
        summary: `Created lending account ${accountCode} for ${customerName}: Actual Given ${moneyStr(calc.principal)}, Expected Return ${moneyStr(calc.totalRepayment)}, Profit ${moneyStr(calc.totalInterest)}`,
        metadata: { requestId: reqId, hasInterest: d.hasInterest, method: effectiveMethod },
      });

      await recomputeDailySnapshot(tx, userId, d.lendingDate);

      const resp = {
        success: true,
        data: { loan, calculation: calc, schedules: scheduleRows },
        message: 'Lending account created and verified',
        savedAt: new Date().toISOString(),
        requestId: reqId,
      };
      await storeIdempotencyResponse(tx, userId, idemKey, 'POST /lending', 201, resp);
      return resp;
    });

    res.status(201).json(responseBody);
  } catch (err: any) {
    if (err?.message === 'CUSTOMER_NOT_FOUND') return fail(res, 'NOT_FOUND', 'Customer not found', 404);
    if (err?.message?.startsWith('CUSTOM_SCHEDULE_INVALID:')) {
      return fail(res, 'VALIDATION_ERROR', err.message.replace('CUSTOM_SCHEDULE_INVALID:', ''), 400);
    }
    handleDbError(res, err, 'Failed to create lending account');
  }
});

// Versioned Edit of Lending Account (NEVER rewrites paid/partial installments or historical payments)
const lendingUpdateSchema = z.object({
  expectedVersion: z.number().int().positive().optional(),
  reason: z.string().trim().min(1).max(300).default('Updated lending terms'),
  notes: z.string().max(600).optional().nullable(),
  requestedAmount: z.number().positive().optional().nullable(),
  totalExpectedRepayment: z.number().positive().optional(),
  hasInterest: z.boolean().optional(),
  interestMethod: interestMethodEnum.optional(),
  interestRate: z.number().nonnegative().optional(),
  interestRatePeriod: ratePeriodEnum.optional(),
  fixedInterestAmount: z.number().nonnegative().optional(),
  durationPeriods: z.number().int().positive().max(600).optional(),
  durationUnit: durationUnitEnum.optional(),
  collectionFrequency: frequencyEnum.optional(),
  customIntervalDays: z.number().int().positive().max(3650).optional().nullable(),
  repaymentStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  expectedCompletionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  recomputeUnpaidSchedule: z.boolean().optional(),
});

router.put('/lending/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const parsed = lendingUpdateSchema.safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid lending ID');
  if (!parsed.success) return failValidation(res, parsed.error);
  const d = parsed.data;
  const reqId = res.locals?.requestId ?? null;

  try {
    const out = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [existing] = await tx
        .select()
        .from(lendingAccounts)
        .where(and(eq(lendingAccounts.id, id), eq(lendingAccounts.userId, userId)))
        .limit(1);
      if (!existing) throw new Error('NOT_FOUND');

      if (d.expectedVersion !== undefined && existing.recordVersion !== d.expectedVersion) {
        throw new Error('VERSION_CONFLICT');
      }

      const [cfg] = await tx
        .select()
        .from(interestConfigurations)
        .where(eq(interestConfigurations.id, existing.interestConfigId))
        .limit(1);

      const scheds = await tx
        .select()
        .from(paymentSchedules)
        .where(and(eq(paymentSchedules.lendingAccountId, id), eq(paymentSchedules.userId, userId)))
        .orderBy(asc(paymentSchedules.installmentNumber));

      const hasPaidRows = scheds.some((s) => s.status === 'paid' || s.status === 'partial' || num(s.actualPaidAmount) > 0);
      const principal = num(existing.principalAmount);
      const paidPrincipal = num(existing.principalRepaid);
      const paidInterest = num(existing.interestCollected);
      const totalReceived = num(existing.totalReceived);

      const nextHasInterest = d.hasInterest ?? existing.hasInterest;
      const nextMethod = nextHasInterest ? (d.interestMethod ?? (cfg?.method as any) ?? 'simple') : 'none';
      const nextRate = nextHasInterest ? (d.interestRate ?? num(cfg?.rate)) : 0;
      const nextRatePeriod = d.interestRatePeriod ?? (cfg?.ratePeriod as any) ?? 'monthly';
      const nextDurationPeriods = d.durationPeriods ?? existing.durationPeriods;
      const nextDurationUnit = d.durationUnit ?? (existing.durationUnit as any);
      const nextFreq = d.collectionFrequency ? normalizeFrequency(d.collectionFrequency) : (existing.collectionFrequency as any);
      const nextStartDate = d.repaymentStartDate ?? existing.repaymentStartDate;

      let nextTotalTarget = num(existing.totalRepaymentTarget);
      let nextInterestTarget = num(existing.totalInterestTarget);
      let termsChanged =
        d.totalExpectedRepayment !== undefined ||
        d.hasInterest !== undefined ||
        d.interestMethod !== undefined ||
        d.interestRate !== undefined ||
        d.fixedInterestAmount !== undefined;

      if (termsChanged) {
        const calc = calculateInterest({
          principal,
          hasInterest: nextHasInterest,
          method: nextMethod,
          rate: nextRate,
          ratePeriod: nextRatePeriod,
          fixedInterestAmount: d.fixedInterestAmount,
          totalExpectedRepayment: d.totalExpectedRepayment ?? (nextMethod === 'fixed_total_return' ? num(existing.totalRepaymentTarget) : undefined),
          durationPeriods: nextDurationPeriods,
          durationUnit: nextDurationUnit,
          collectionFrequency: nextFreq,
          installmentCount: nextDurationPeriods,
          startDate: nextStartDate,
          customIntervalDays: d.customIntervalDays ?? existing.customIntervalDays,
        });
        nextTotalTarget = calc.totalRepayment;
        nextInterestTarget = calc.totalInterest;

        if (toPaise(nextTotalTarget) < toPaise(totalReceived)) {
          throw new Error(`TARGET_BELOW_RECEIVED:${moneyStr(totalReceived)}`);
        }
      }

      const nextOutP = Math.max(0, subMoney(principal, paidPrincipal));
      const nextOutI = Math.max(0, subMoney(nextInterestTarget, paidInterest));
      const nextRemaining = addMoney(nextOutP, nextOutI);

      const historyWarning =
        hasPaidRows && termsChanged
          ? 'Existing paid/partial installments and payment records were preserved unchanged. Only remaining unpaid balances/installments reflect the revised target.'
          : null;

      // Update interest config without touching past payments
      if (cfg && (termsChanged || d.durationPeriods !== undefined || d.durationUnit !== undefined)) {
        await tx
          .update(interestConfigurations)
          .set({
            hasInterest: nextHasInterest,
            method: nextMethod,
            rate: String(nextRate),
            ratePeriod: nextRatePeriod,
            fixedInterestAmount:
              d.fixedInterestAmount !== undefined
                ? moneyStr(d.fixedInterestAmount)
                : nextMethod === 'fixed_total_return'
                  ? moneyStr(nextInterestTarget)
                  : cfg.fixedInterestAmount,
            targetTotalRepayment: moneyStr(nextTotalTarget),
            durationPeriods: nextDurationPeriods,
            durationUnit: nextDurationUnit,
          })
          .where(eq(interestConfigurations.id, cfg.id));
      }

      // Optionally recompute ONLY pending/overdue unpaid rows (never touch paid/partial rows!)
      let updatedCompletionDate = d.expectedCompletionDate ?? existing.expectedCompletionDate;
      if (d.recomputeUnpaidSchedule && (termsChanged || d.collectionFrequency || d.repaymentStartDate || d.durationPeriods)) {
        const lockedRows = scheds.filter(
          (s) => s.status === 'paid' || s.status === 'partial' || num(s.actualPaidAmount) > 0
        );
        const editableRows = scheds.filter(
          (s) => !(s.status === 'paid' || s.status === 'partial' || num(s.actualPaidAmount) > 0)
        );
        for (const row of editableRows) {
          await tx.delete(paymentSchedules).where(eq(paymentSchedules.id, row.id));
        }

        const remainingInstCount = Math.max(1, editableRows.length || 1);
        const nextInstBaseDate =
          editableRows[0]?.scheduledDate && !d.repaymentStartDate
            ? editableRows[0].scheduledDate
            : lockedRows.length > 0
              ? addPeriod(lockedRows[lockedRows.length - 1].scheduledDate, nextFreq, 1, d.customIntervalDays ?? existing.customIntervalDays)
              : nextStartDate;

        if (toPaise(nextRemaining) > 0) {
          const remTargetPaise = toPaise(nextRemaining);
          const remPPaise = toPaise(nextOutP);
          const remIPaise = toPaise(nextOutI);
          const baseTotal = Math.floor(remTargetPaise / remainingInstCount);
          const baseP = Math.floor(remPPaise / remainingInstCount);
          let leftTotal = remTargetPaise;
          let leftP = remPPaise;
          let leftI = remIPaise;
          const today = todayInTimezone();
          const startIdx = lockedRows.length;

          const newRows: Array<typeof paymentSchedules.$inferInsert> = [];
          for (let i = 0; i < remainingInstCount; i++) {
            const isLast = i === remainingInstCount - 1;
            const amtPaise = isLast ? leftTotal : Math.min(baseTotal, leftTotal);
            const pPart = isLast ? leftP : Math.min(baseP, leftP, amtPaise);
            const iPart = amtPaise - pPart;
            leftTotal -= amtPaise;
            leftP -= pPart;
            leftI -= iPart;
            const dueDate =
              i === 0
                ? nextInstBaseDate
                : addPeriod(nextInstBaseDate, nextFreq, i, d.customIntervalDays ?? existing.customIntervalDays);
            newRows.push({
              userId,
              lendingAccountId: id,
              customerId: existing.customerId,
              installmentNumber: startIdx + i + 1,
              scheduledDate: dueDate,
              scheduledPrincipal: moneyStr(fromPaise(pPart)),
              scheduledInterest: moneyStr(fromPaise(iPart)),
              scheduledAmount: moneyStr(fromPaise(amtPaise)),
              status: dueDate < today ? 'overdue' : 'pending',
            });
          }
          await tx.insert(paymentSchedules).values(newRows);
          updatedCompletionDate = newRows[newRows.length - 1].scheduledDate;
        }
      }

      const nextStatus =
        existing.status === 'cancelled' || existing.isArchived
          ? existing.status
          : !existing.isActive
            ? 'inactive'
            : nextRemaining <= 0.01
              ? 'completed'
              : totalReceived > 0
                ? 'partially_repaid'
                : 'active';

      const nextVersion = existing.recordVersion + 1;
      const [updated] = await tx
        .update(lendingAccounts)
        .set({
          notes: d.notes !== undefined ? d.notes : existing.notes,
          requestedAmount: d.requestedAmount !== undefined ? (d.requestedAmount ? moneyStr(d.requestedAmount) : null) : existing.requestedAmount,
          hasInterest: nextHasInterest,
          totalInterestTarget: moneyStr(nextInterestTarget),
          totalRepaymentTarget: moneyStr(nextTotalTarget),
          outstandingPrincipal: moneyStr(nextOutP),
          outstandingInterest: moneyStr(nextOutI),
          durationPeriods: nextDurationPeriods,
          durationUnit: nextDurationUnit,
          collectionFrequency: nextFreq,
          customIntervalDays: d.customIntervalDays !== undefined ? d.customIntervalDays : existing.customIntervalDays,
          repaymentStartDate: nextStartDate,
          expectedCompletionDate: updatedCompletionDate,
          status: nextStatus,
          recordVersion: nextVersion,
          updatedAt: new Date(),
          updatedBy: req.user?.email ?? null,
        })
        .where(and(eq(lendingAccounts.id, id), eq(lendingAccounts.userId, userId)))
        .returning();

      await recordVersionSnapshot(tx, {
        userId,
        entityType: 'lending',
        entityId: id,
        versionNumber: nextVersion,
        actionType: 'UPDATE',
        previousRecord: existing as unknown as Record<string, unknown>,
        newRecord: updated as unknown as Record<string, unknown>,
        reason: d.reason,
        transactionDate: existing.lendingDate,
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
      });

      await recordAuditLog(tx, {
        userId,
        action: 'UPDATE',
        entityType: 'lending',
        entityId: id,
        summary: `Updated loan ${existing.accountCode} (v${nextVersion}): ${d.reason}`,
        metadata: { requestId: reqId, hasPaidRows, historyWarning },
      });

      return { loan: updated, historyWarning };
    });

    ok(res, out, 'Lending account updated with version history');
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return fail(res, 'NOT_FOUND', 'Lending account not found', 404);
    if (err?.message === 'VERSION_CONFLICT') return fail(res, 'VERSION_CONFLICT', 'This loan was modified by another session. Reload before saving.', 409);
    if (err?.message?.startsWith('TARGET_BELOW_RECEIVED:')) {
      return fail(res, 'VALIDATION_ERROR', `Expected total repayment cannot be less than already received amount (${err.message.split(':')[1]}).`, 400);
    }
    handleDbError(res, err, 'Failed to update lending account');
  }
});

// Editable Lending Status Toggle (active <-> inactive, completed, cancelled, archived)
const statusToggleSchema = z.object({
  status: loanStatusEnum,
  isActive: z.boolean().optional(),
  reason: z.string().trim().max(300).optional(),
  confirmWithPayments: z.boolean().optional(),
});

router.patch('/lending/:id/status', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const parsed = statusToggleSchema.safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid lending ID');
  if (!parsed.success) return failValidation(res, parsed.error);
  const { status, reason, confirmWithPayments } = parsed.data;
  const reqId = res.locals?.requestId ?? null;

  try {
    const updated = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [existing] = await tx
        .select()
        .from(lendingAccounts)
        .where(and(eq(lendingAccounts.id, id), eq(lendingAccounts.userId, userId)))
        .limit(1);
      if (!existing) throw new Error('NOT_FOUND');

      const hasPayments = num(existing.totalReceived) > 0;
      const isDeactivating = status === 'inactive' || status === 'cancelled' || status === 'archived';
      if (hasPayments && isDeactivating && !confirmWithPayments) {
        throw new Error('CONFIRM_REQUIRED');
      }

      const nextIsActive =
        parsed.data.isActive !== undefined
          ? parsed.data.isActive
          : status === 'active' || status === 'partially_repaid';
      const nextIsArchived = status === 'archived';
      const nextVersion = existing.recordVersion + 1;

      const [row] = await tx
        .update(lendingAccounts)
        .set({
          status,
          isActive: nextIsArchived ? false : nextIsActive,
          isArchived: nextIsArchived,
          archivedAt: nextIsArchived ? new Date() : existing.isArchived && !nextIsArchived ? null : existing.archivedAt,
          archivedReason: nextIsArchived ? (reason || 'Archived by user') : existing.archivedReason,
          recordVersion: nextVersion,
          updatedAt: new Date(),
          updatedBy: req.user?.email ?? null,
        })
        .where(and(eq(lendingAccounts.id, id), eq(lendingAccounts.userId, userId)))
        .returning();

      await recordVersionSnapshot(tx, {
        userId,
        entityType: 'lending',
        entityId: id,
        versionNumber: nextVersion,
        actionType: nextIsArchived ? 'ARCHIVE' : 'UPDATE',
        previousRecord: existing as unknown as Record<string, unknown>,
        newRecord: row as unknown as Record<string, unknown>,
        reason: reason || `Status changed from ${existing.status} to ${status}`,
        transactionDate: todayInTimezone(),
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
      });

      await recordAuditLog(tx, {
        userId,
        action: 'STATUS_CHANGE',
        entityType: 'lending',
        entityId: id,
        summary: `Loan ${existing.accountCode} status changed: ${existing.status} → ${status} (active=${row.isActive})${reason ? ` — ${reason}` : ''}`,
        metadata: { requestId: reqId, hasPayments, confirmWithPayments: !!confirmWithPayments },
      });

      return row;
    });

    ok(res, updated, `Loan status updated to ${updated.status}`);
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return fail(res, 'NOT_FOUND', 'Lending account not found', 404);
    if (err?.message === 'CONFIRM_REQUIRED') {
      return fail(
        res,
        'CONFIRM_REQUIRED',
        'This loan already has recorded payments. Confirm before marking it inactive, cancelled, or archived. All payment history will be preserved.',
        409
      );
    }
    handleDbError(res, err, 'Failed to update loan status');
  }
});

// Edit Pending / Unpaid Installment Rows (never alters paid rows, exact paise reconciliation)
const scheduleEditSchema = z.object({
  reason: z.string().trim().max(300).optional(),
  rows: z.array(
    z.object({
      id: z.number().int().positive(),
      scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      scheduledAmount: z.number().nonnegative(),
      status: z.enum(['pending', 'rescheduled', 'cancelled', 'skipped', 'waived']).optional(),
      notes: z.string().max(300).optional().nullable(),
    })
  ).min(1),
});

router.put('/lending/:id/schedule', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const parsed = scheduleEditSchema.safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid lending ID');
  if (!parsed.success) return failValidation(res, parsed.error);
  const reqId = res.locals?.requestId ?? null;

  try {
    const out = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [loan] = await tx
        .select()
        .from(lendingAccounts)
        .where(and(eq(lendingAccounts.id, id), eq(lendingAccounts.userId, userId)))
        .limit(1);
      if (!loan) throw new Error('NOT_FOUND');

      const allScheds = await tx
        .select()
        .from(paymentSchedules)
        .where(and(eq(paymentSchedules.lendingAccountId, id), eq(paymentSchedules.userId, userId)))
        .orderBy(asc(paymentSchedules.installmentNumber));

      const schedMap = new Map(allScheds.map((s) => [s.id, s]));
      const editMap = new Map(parsed.data.rows.map((r) => [r.id, r]));

      for (const r of parsed.data.rows) {
        const orig = schedMap.get(r.id);
        if (!orig) throw new Error(`SCHED_NOT_FOUND:${r.id}`);
        if (orig.status === 'paid' || num(orig.actualPaidAmount) > 0) {
          throw new Error(`SCHED_LOCKED:${orig.installmentNumber}`);
        }
      }

      // Verify exact total paise reconciliation across all active (non-cancelled) installments
      let totalPaise = 0;
      for (const s of allScheds) {
        const edit = editMap.get(s.id);
        const effStatus = edit?.status ?? s.status;
        if (effStatus === 'cancelled') continue;
        totalPaise += edit ? toPaise(edit.scheduledAmount) : toPaise(s.scheduledAmount);
      }

      const targetPaise = toPaise(loan.totalRepaymentTarget);
      if (totalPaise !== targetPaise) {
        throw new Error(`RECONCILE_MISMATCH:${fromPaise(totalPaise).toFixed(2)}:${fromPaise(targetPaise).toFixed(2)}`);
      }

      const today = todayInTimezone();
      for (const r of parsed.data.rows) {
        const orig = schedMap.get(r.id)!;
        const newStatus =
          r.status ??
          (r.scheduledDate !== orig.scheduledDate ? 'rescheduled' : r.scheduledDate < today ? 'overdue' : 'pending');
        await tx
          .update(paymentSchedules)
          .set({
            scheduledDate: r.scheduledDate,
            scheduledAmount: moneyStr(r.scheduledAmount),
            scheduledPrincipal: moneyStr(r.scheduledAmount),
            scheduledInterest: '0.00',
            status: newStatus,
            notes: r.notes !== undefined ? r.notes : orig.notes,
            updatedAt: new Date(),
          })
          .where(eq(paymentSchedules.id, r.id));
      }

      const refreshed = await tx
        .select()
        .from(paymentSchedules)
        .where(and(eq(paymentSchedules.lendingAccountId, id), eq(paymentSchedules.userId, userId)))
        .orderBy(asc(paymentSchedules.installmentNumber));

      const activeSorted = refreshed.filter((s) => s.status !== 'cancelled').sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));
      const newCompletionDate = activeSorted[activeSorted.length - 1]?.scheduledDate ?? loan.expectedCompletionDate;

      await tx
        .update(lendingAccounts)
        .set({
          expectedCompletionDate: newCompletionDate,
          recordVersion: loan.recordVersion + 1,
          updatedAt: new Date(),
          updatedBy: req.user?.email ?? null,
        })
        .where(eq(lendingAccounts.id, id));

      await recordAuditLog(tx, {
        userId,
        action: 'SCHEDULE_UPDATE',
        entityType: 'lending',
        entityId: id,
        summary: `Updated ${parsed.data.rows.length} pending installment(s) on ${loan.accountCode}${parsed.data.reason ? `: ${parsed.data.reason}` : ''}`,
        metadata: { requestId: reqId },
      });

      return refreshed.map((s) => ({
        ...s,
        remainingAmount: Math.max(0, subMoney(num(s.scheduledAmount), num(s.actualPaidAmount))),
        calendarStatus: computeCalendarStatus(s, today),
      }));
    });

    ok(res, out, 'Repayment schedule updated and reconciled');
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return fail(res, 'NOT_FOUND', 'Lending account not found', 404);
    if (err?.message?.startsWith('SCHED_NOT_FOUND:')) return fail(res, 'NOT_FOUND', 'Installment row not found', 404);
    if (err?.message?.startsWith('SCHED_LOCKED:')) {
      return fail(res, 'LOCKED', `Installment #${err.message.split(':')[1]} already has payments and cannot be overwritten.`, 409);
    }
    if (err?.message?.startsWith('RECONCILE_MISMATCH:')) {
      const [, got, want] = err.message.split(':');
      return fail(res, 'VALIDATION_ERROR', `Schedule total (${got}) must exactly equal loan target (${want}).`, 400);
    }
    handleDbError(res, err, 'Failed to update schedule');
  }
});

// Soft-archive lending account (never destroys payment history)
router.delete('/lending/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'Archived by user';
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid lending ID');
  const reqId = res.locals?.requestId ?? null;
  try {
    const archived = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [existing] = await tx
        .select()
        .from(lendingAccounts)
        .where(and(eq(lendingAccounts.id, id), eq(lendingAccounts.userId, userId)))
        .limit(1);
      if (!existing) return null;

      const nextVersion = existing.recordVersion + 1;
      const [row] = await tx
        .update(lendingAccounts)
        .set({
          isArchived: true,
          isActive: false,
          status: 'archived',
          archivedAt: new Date(),
          archivedReason: reason,
          recordVersion: nextVersion,
          updatedAt: new Date(),
          updatedBy: req.user?.email ?? null,
        })
        .where(and(eq(lendingAccounts.id, id), eq(lendingAccounts.userId, userId)))
        .returning();

      await recordVersionSnapshot(tx, {
        userId,
        entityType: 'lending',
        entityId: id,
        versionNumber: nextVersion,
        actionType: 'ARCHIVE',
        previousRecord: existing as unknown as Record<string, unknown>,
        newRecord: row as unknown as Record<string, unknown>,
        reason,
        transactionDate: todayInTimezone(),
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
      });

      await recordAuditLog(tx, {
        userId,
        action: 'ARCHIVE',
        entityType: 'lending',
        entityId: id,
        summary: `Archived lending account ${existing.accountCode} (all schedules & payments preserved): ${reason}`,
        metadata: { requestId: reqId },
      });
      return row;
    });
    if (!archived) return fail(res, 'NOT_FOUND', 'Lending account not found', 404);
    ok(res, archived, 'Lending account archived safely');
  } catch (err) {
    handleDbError(res, err, 'Failed to archive lending account');
  }
});

// Restore archived lending account
router.post('/lending/:id/restore', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid lending ID');
  const reqId = res.locals?.requestId ?? null;
  try {
    const restored = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [existing] = await tx
        .select()
        .from(lendingAccounts)
        .where(and(eq(lendingAccounts.id, id), eq(lendingAccounts.userId, userId)))
        .limit(1);
      if (!existing) return null;

      const remainingTotal = addMoney(num(existing.outstandingPrincipal), num(existing.outstandingInterest));
      const nextStatus = remainingTotal <= 0.01 ? 'completed' : num(existing.totalReceived) > 0 ? 'partially_repaid' : 'active';
      const nextVersion = existing.recordVersion + 1;

      const [row] = await tx
        .update(lendingAccounts)
        .set({
          isArchived: false,
          isActive: nextStatus !== 'completed',
          status: nextStatus,
          archivedAt: null,
          archivedReason: null,
          recordVersion: nextVersion,
          updatedAt: new Date(),
          updatedBy: req.user?.email ?? null,
        })
        .where(and(eq(lendingAccounts.id, id), eq(lendingAccounts.userId, userId)))
        .returning();

      await recordVersionSnapshot(tx, {
        userId,
        entityType: 'lending',
        entityId: id,
        versionNumber: nextVersion,
        actionType: 'UPDATE',
        previousRecord: existing as unknown as Record<string, unknown>,
        newRecord: row as unknown as Record<string, unknown>,
        reason: 'Restored archived lending account',
        transactionDate: todayInTimezone(),
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
      });

      await recordAuditLog(tx, {
        userId,
        action: 'RESTORE',
        entityType: 'lending',
        entityId: id,
        summary: `Restored archived lending account ${existing.accountCode} as ${nextStatus}`,
        metadata: { requestId: reqId },
      });
      return row;
    });
    if (!restored) return fail(res, 'NOT_FOUND', 'Lending account not found', 404);
    ok(res, restored, 'Lending account restored');
  } catch (err) {
    handleDbError(res, err, 'Failed to restore lending account');
  }
});

// --- Borrowing (Strictly Separate) ---
const borrowingSchema = z.object({
  lenderName: z.string().trim().min(1).max(120),
  lenderPhone: z.string().trim().max(30).optional().nullable(),
  borrowedAmount: z.number().positive(),
  borrowingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  interestMethod: interestMethodEnum.default('simple'),
  interestRate: z.number().nonnegative().default(0),
  interestRatePeriod: ratePeriodEnum.default('monthly'),
  fixedInterestAmount: z.number().nonnegative().optional(),
  durationPeriods: z.number().int().positive().max(600).default(12),
  durationUnit: durationUnitEnum.default('months'),
  paymentFrequency: frequencyEnum.default('monthly'),
  repaymentStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  paymentMethod: z.enum(['cash', 'upi', 'bank_transfer', 'card', 'cheque', 'other']).default('bank_transfer'),
  notes: z.string().max(600).optional().nullable(),
});

router.get('/borrowing', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const [borrows, configs, scheds] = await Promise.all([
      db.select().from(borrowingAccounts).where(and(eq(borrowingAccounts.userId, userId), eq(borrowingAccounts.isArchived, false))).orderBy(desc(borrowingAccounts.borrowingDate), desc(borrowingAccounts.id)),
      db.select().from(interestConfigurations).where(eq(interestConfigurations.userId, userId)),
      db.select().from(paymentSchedules).where(eq(paymentSchedules.userId, userId)),
    ]);

    const cfgMap = new Map(configs.map((c) => [c.id, c]));
    const today = todayInTimezone();

    const rows = borrows.map((b) => {
      const bScheds = scheds
        .filter((s) => s.borrowingAccountId === b.id && !['paid', 'waived', 'skipped', 'cancelled'].includes(s.status))
        .sort((a, b2) => a.scheduledDate.localeCompare(b2.scheduledDate));
      const nextDueDate = bScheds[0]?.scheduledDate ?? b.nextDueDate;
      const totalRemaining = addMoney(num(b.outstandingPrincipal), num(b.outstandingInterest));
      const status = totalRemaining <= 0 ? 'completed' : nextDueDate && nextDueDate < today ? 'overdue' : b.status;

      return {
        ...b,
        status,
        totalRemaining,
        nextDueDate,
        daysRemaining: nextDueDate ? calendarDaysDiff(today, nextDueDate) : null,
        completionPercent: safePercent(num(b.totalRepaid), num(b.totalPayableTarget)),
        interestConfig: cfgMap.get(b.interestConfigId) ?? null,
      };
    });

    ok(res, rows);
  } catch (err) {
    console.error('GET /borrowing failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load borrowing accounts', 500);
  }
});

router.post('/borrowing', async (req: AuthRequest, res) => {
  const parsed = borrowingSchema.safeParse(req.body);
  if (!parsed.success) return failValidation(res, parsed.error);
  const d = parsed.data;
  const idemKey = getIdemKey(req);
  const reqId = res.locals?.requestId ?? null;
  try {
    const cached = await findIdempotencyResponse(req.dbUserId!, idemKey, db);
    if (cached) return res.status(cached.responseStatus).json(cached.responseBody);

    const responseBody = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const normalizedFreq = normalizeFrequency(d.paymentFrequency);
      const calc = calculateInterest({
        principal: d.borrowedAmount,
        method: d.interestMethod,
        rate: d.interestRate,
        ratePeriod: d.interestRatePeriod,
        fixedInterestAmount: d.fixedInterestAmount,
        durationPeriods: d.durationPeriods,
        durationUnit: d.durationUnit,
        collectionFrequency: normalizedFreq,
        installmentCount: d.durationPeriods,
        startDate: d.repaymentStartDate,
      });

      const [cfg] = await tx
        .insert(interestConfigurations)
        .values({
          userId,
          method: d.interestMethod,
          hasInterest: d.interestMethod !== 'none',
          rate: String(d.interestRate),
          ratePeriod: d.interestRatePeriod,
          fixedInterestAmount: d.fixedInterestAmount !== undefined ? moneyStr(d.fixedInterestAmount) : null,
          targetTotalRepayment: moneyStr(calc.totalRepayment),
          durationPeriods: d.durationPeriods,
          durationUnit: d.durationUnit,
        })
        .returning();

      const scheduleRows = generateScheduleRows(d.repaymentStartDate, normalizedFreq, calc.scheduleBreakdown);
      const expectedCompletionDate = scheduleRows[scheduleRows.length - 1]?.scheduledDate ?? d.repaymentStartDate;
      const accountCode = `BRW-${d.borrowingDate.replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const [borrow] = await tx
        .insert(borrowingAccounts)
        .values({
          userId,
          interestConfigId: cfg.id,
          accountCode,
          lenderName: d.lenderName,
          lenderPhone: d.lenderPhone ?? null,
          borrowedAmount: moneyStr(calc.principal),
          totalInterestPayable: moneyStr(calc.totalInterest),
          totalPayableTarget: moneyStr(calc.totalRepayment),
          outstandingPrincipal: moneyStr(calc.principal),
          outstandingInterest: moneyStr(calc.totalInterest),
          borrowingDate: d.borrowingDate,
          paymentFrequency: normalizedFreq,
          nextDueDate: d.repaymentStartDate,
          expectedCompletionDate,
          installmentAmount: moneyStr(calc.installmentAmount),
          status: 'active',
          notes: d.notes ?? null,
        })
        .returning();

      if (scheduleRows.length > 0) {
        await tx.insert(paymentSchedules).values(
          scheduleRows.map((s) => ({
            userId,
            borrowingAccountId: borrow.id,
            installmentNumber: s.installmentNumber,
            scheduledDate: s.scheduledDate,
            scheduledPrincipal: s.scheduledPrincipal,
            scheduledInterest: s.scheduledInterest,
            scheduledAmount: s.scheduledAmount,
            status: s.status,
          }))
        );
      }

      await recordLedgerTransaction(tx, {
        userId,
        txnDate: d.borrowingDate,
        txnType: 'borrowing_received',
        direction: 'in',
        amount: d.borrowedAmount,
        category: 'Borrowing',
        counterparty: d.lenderName,
        description: `Borrowed funds ${accountCode} from ${d.lenderName}`,
        paymentMethod: d.paymentMethod,
        reference: accountCode,
        sourceTable: 'borrowing_accounts',
        sourceId: borrow.id,
        entries: [
          { account: 'cash', entryType: 'debit', amount: d.borrowedAmount },
          { account: 'payable', entryType: 'credit', amount: d.borrowedAmount },
        ],
      });

      await recordVersionSnapshot(tx, {
        userId,
        entityType: 'borrowing',
        entityId: borrow.id,
        versionNumber: 1,
        actionType: 'CREATE',
        newRecord: borrow as unknown as Record<string, unknown>,
        transactionDate: d.borrowingDate,
        requestId: reqId,
        actorEmail: req.user?.email ?? null,
      });

      await recordAuditLog(tx, {
        userId,
        action: 'CREATE',
        entityType: 'borrowing',
        entityId: borrow.id,
        summary: `Created borrowing account ${accountCode} from ${d.lenderName}: ${moneyStr(calc.principal)}`,
        metadata: { requestId: reqId },
      });

      await recomputeDailySnapshot(tx, userId, d.borrowingDate);

      const resp = {
        success: true,
        data: { borrowing: borrow, calculation: calc },
        message: 'Borrowing account created and verified',
        savedAt: new Date().toISOString(),
        requestId: reqId,
      };
      await storeIdempotencyResponse(tx, userId, idemKey, 'POST /borrowing', 201, resp);
      return resp;
    });
    res.status(201).json(responseBody);
  } catch (err) {
    handleDbError(res, err, 'Failed to create borrowing account');
  }
});

// --- Atomic Payments (Idempotency Protected, Partial + Advance Credit + Installment Targeting) ---
const paymentSchema = z.object({
  direction: z.enum(['received', 'paid']).default('received'),
  lendingAccountId: z.number().int().positive().optional(),
  borrowingAccountId: z.number().int().positive().optional(),
  scheduleId: z.number().int().positive().optional().nullable(),
  amount: z.number().positive(),
  principalAllocation: z.number().nonnegative().optional(),
  interestAllocation: z.number().nonnegative().optional(),
  allowAdvance: z.boolean().optional(),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  paymentMethod: z.enum(['cash', 'upi', 'bank_transfer', 'card', 'cheque', 'other']).default('cash'),
  reference: z.string().max(100).optional().nullable(),
  notes: z.string().max(600).optional().nullable(),
  idempotencyKey: z.string().min(8).max(120).optional(),
});

router.get('/payments', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const [payRows, custRows] = await Promise.all([
      db.select().from(payments).where(eq(payments.userId, userId)).orderBy(desc(payments.paymentDate), desc(payments.id)),
      db.select({ id: customers.id, name: customers.name }).from(customers).where(eq(customers.userId, userId)),
    ]);
    const custMap = new Map(custRows.map((c) => [c.id, c.name]));
    ok(
      res,
      payRows.map((p) => ({
        ...p,
        customerName: p.customerId ? custMap.get(p.customerId) ?? null : null,
      }))
    );
  } catch (err) {
    console.error('GET /payments failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load payments', 500);
  }
});

router.post('/payments', async (req: AuthRequest, res) => {
  const parsed = paymentSchema.safeParse(req.body);
  if (!parsed.success) return failValidation(res, parsed.error);
  const d = parsed.data;
  if (d.direction === 'received' && !d.lendingAccountId) {
    return fail(res, 'VALIDATION_ERROR', 'Lending account is required for received payment');
  }
  if (d.direction === 'paid' && !d.borrowingAccountId) {
    return fail(res, 'VALIDATION_ERROR', 'Borrowing account is required for outgoing repayment');
  }

  const idemKey = getIdemKey(req, d.idempotencyKey) ?? null;
  const reqId = res.locals?.requestId ?? null;

  try {
    const userId = req.dbUserId!;
    if (idemKey) {
      const [existingIdem] = await db
        .select()
        .from(idempotencyRecords)
        .where(and(eq(idempotencyRecords.userId, userId), eq(idempotencyRecords.key, idemKey)))
        .limit(1);
      if (existingIdem) {
        return res.status(existingIdem.responseStatus).json(existingIdem.responseBody);
      }
    }

    const txResult = await db.transaction(async (tx) => {
      const result = await (async () => {
        if (d.direction === 'received') {
          const [loan] = await tx
            .select()
            .from(lendingAccounts)
            .where(and(eq(lendingAccounts.id, d.lendingAccountId!), eq(lendingAccounts.userId, userId)))
            .limit(1);
          if (!loan) throw new Error('LOAN_NOT_FOUND');

          const [cust] = await tx.select({ name: customers.name }).from(customers).where(eq(customers.id, loan.customerId)).limit(1);
          const outP = num(loan.outstandingPrincipal);
          const outI = num(loan.outstandingInterest);
          const totalRemaining = addMoney(outP, outI);
          const allowAdvance = d.allowAdvance !== false;

          if (!allowAdvance && totalRemaining <= 0) {
            throw new Error('ALREADY_SETTLED');
          }
          if (!allowAdvance && toPaise(d.amount) > toPaise(totalRemaining) + 1) {
            throw new Error(`AMOUNT_EXCEEDS_OUTSTANDING:${moneyStr(totalRemaining)}`);
          }

          // Split between amount applied to outstanding balance and advance credit (excess never discarded!)
          const applyAmount = Math.min(d.amount, Math.max(0, totalRemaining));
          const advanceAlloc = Math.max(0, subMoney(d.amount, applyAmount));

          let iAlloc = 0;
          let pAlloc = 0;
          if (applyAmount > 0) {
            iAlloc = d.interestAllocation !== undefined ? Math.min(outI, d.interestAllocation, applyAmount) : Math.min(outI, applyAmount);
            pAlloc = d.principalAllocation !== undefined ? Math.min(outP, d.principalAllocation, subMoney(applyAmount, iAlloc)) : Math.min(outP, subMoney(applyAmount, iAlloc));
            const leftover = subMoney(applyAmount, addMoney(iAlloc, pAlloc));
            if (leftover > 0) {
              if (subMoney(outP, pAlloc) >= leftover) pAlloc = addMoney(pAlloc, leftover);
              else iAlloc = Math.min(outI, addMoney(iAlloc, leftover));
            }
          }

          const [payment] = await tx
            .insert(payments)
            .values({
              userId,
              direction: 'received',
              lendingAccountId: loan.id,
              customerId: loan.customerId,
              scheduleId: d.scheduleId ?? null,
              amount: moneyStr(d.amount),
              principalAllocation: moneyStr(pAlloc),
              interestAllocation: moneyStr(iAlloc),
              advanceAllocation: moneyStr(advanceAlloc),
              paymentDate: d.paymentDate,
              paymentMethod: d.paymentMethod,
              reference: d.reference ?? null,
              notes: d.notes ?? null,
              idempotencyKey: idemKey ?? null,
            })
            .returning();

          // Apply payment to targeted schedule first (if provided), then FIFO across open schedules
          const allLoanScheds = await tx
            .select()
            .from(paymentSchedules)
            .where(and(eq(paymentSchedules.lendingAccountId, loan.id), eq(paymentSchedules.userId, userId)))
            .orderBy(asc(paymentSchedules.installmentNumber));

          const orderedScheds = d.scheduleId
            ? [
                ...allLoanScheds.filter((s) => s.id === d.scheduleId),
                ...allLoanScheds.filter((s) => s.id !== d.scheduleId),
              ]
            : allLoanScheds;

          let remainingToApply = applyAmount;
          let pPool = pAlloc;
          for (const s of orderedScheds) {
            if (remainingToApply <= 0) break;
            if (['paid', 'waived', 'skipped', 'cancelled'].includes(s.status)) continue;
            const due = subMoney(num(s.scheduledAmount), num(s.actualPaidAmount));
            if (due <= 0) continue;
            const applyNow = Math.min(due, remainingToApply);
            const newPaid = addMoney(num(s.actualPaidAmount), applyNow);
            const newStatus = toPaise(newPaid) >= toPaise(s.scheduledAmount) ? 'paid' : 'partial';
            await tx
              .update(paymentSchedules)
              .set({
                actualPaidAmount: moneyStr(newPaid),
                actualPaymentDate: d.paymentDate,
                status: newStatus,
                updatedAt: new Date(),
              })
              .where(eq(paymentSchedules.id, s.id));

            const pForRow = Math.min(pPool, applyNow);
            const iForRow = Math.max(0, subMoney(applyNow, pForRow));
            pPool = Math.max(0, subMoney(pPool, pForRow));

            await tx.insert(paymentAllocations).values({
              userId,
              paymentId: payment.id,
              scheduleId: s.id,
              principalAmount: moneyStr(pForRow),
              interestAmount: moneyStr(iForRow),
            });
            remainingToApply = subMoney(remainingToApply, applyNow);
          }

          const newPrincipalRepaid = addMoney(num(loan.principalRepaid), pAlloc);
          const newInterestCollected = addMoney(num(loan.interestCollected), iAlloc);
          const newTotalReceived = addMoney(num(loan.totalReceived), d.amount);
          const newAdvanceCredit = addMoney(num(loan.advanceCredit), advanceAlloc);
          const newOutP = Math.max(0, subMoney(outP, pAlloc));
          const newOutI = Math.max(0, subMoney(outI, iAlloc));
          const newStatus =
            addMoney(newOutP, newOutI) <= 0.01
              ? 'completed'
              : !loan.isActive
                ? 'inactive'
                : 'partially_repaid';

          const [updatedLoan] = await tx
            .update(lendingAccounts)
            .set({
              principalRepaid: moneyStr(newPrincipalRepaid),
              interestCollected: moneyStr(newInterestCollected),
              totalReceived: moneyStr(newTotalReceived),
              advanceCredit: moneyStr(newAdvanceCredit),
              outstandingPrincipal: moneyStr(newOutP),
              outstandingInterest: moneyStr(newOutI),
              status: newStatus,
              updatedAt: new Date(),
              updatedBy: req.user?.email ?? null,
            })
            .where(eq(lendingAccounts.id, loan.id))
            .returning();

          if (pAlloc > 0) {
            await recordLedgerTransaction(tx, {
              userId,
              txnDate: d.paymentDate,
              txnType: 'loan_repayment',
              direction: 'in',
              amount: pAlloc,
              category: 'Loan Repayment',
              counterparty: cust?.name ?? null,
              description: `Principal collected for ${loan.accountCode} from ${cust?.name ?? 'Customer'}`,
              paymentMethod: d.paymentMethod,
              reference: d.reference || loan.accountCode,
              sourceTable: 'payments',
              sourceId: payment.id,
              entries: [
                { account: 'cash', entryType: 'debit', amount: pAlloc },
                { account: 'receivable', entryType: 'credit', amount: pAlloc },
              ],
            });
          }
          if (iAlloc > 0) {
            await recordLedgerTransaction(tx, {
              userId,
              txnDate: d.paymentDate,
              txnType: 'interest_received',
              direction: 'in',
              amount: iAlloc,
              category: 'Interest Received',
              counterparty: cust?.name ?? null,
              description: `Interest / profit received for ${loan.accountCode} from ${cust?.name ?? 'Customer'}`,
              paymentMethod: d.paymentMethod,
              reference: d.reference || loan.accountCode,
              sourceTable: 'payments',
              sourceId: payment.id,
              entries: [
                { account: 'cash', entryType: 'debit', amount: iAlloc },
                { account: 'interest_income', entryType: 'credit', amount: iAlloc },
              ],
            });
          }
          if (advanceAlloc > 0) {
            await recordLedgerTransaction(tx, {
              userId,
              txnDate: d.paymentDate,
              txnType: 'loan_repayment',
              direction: 'in',
              amount: advanceAlloc,
              category: 'Advance Credit',
              counterparty: cust?.name ?? null,
              description: `Advance / unapplied credit recorded for ${loan.accountCode} from ${cust?.name ?? 'Customer'}`,
              paymentMethod: d.paymentMethod,
              reference: d.reference || loan.accountCode,
              sourceTable: 'payments',
              sourceId: payment.id,
              entries: [
                { account: 'cash', entryType: 'debit', amount: advanceAlloc },
                { account: 'advance_credit', entryType: 'credit', amount: advanceAlloc },
              ],
            });
          }

          await recordAuditLog(tx, {
            userId,
            action: 'payment_received',
            entityType: 'payment',
            entityId: payment.id,
            summary: `Collected ${moneyStr(d.amount)} (P: ${moneyStr(pAlloc)}, Profit/I: ${moneyStr(iAlloc)}, Advance: ${moneyStr(advanceAlloc)}) on ${loan.accountCode}`,
            metadata: { requestId: reqId, lendingAccountId: loan.id, scheduleId: d.scheduleId ?? null },
          });

          return { payment, account: updatedLoan, advanceCredited: advanceAlloc };
        } else {
          // Outgoing borrowing repayment
          const [borrow] = await tx
            .select()
            .from(borrowingAccounts)
            .where(and(eq(borrowingAccounts.id, d.borrowingAccountId!), eq(borrowingAccounts.userId, userId)))
            .limit(1);
          if (!borrow) throw new Error('BORROW_NOT_FOUND');

          const outP = num(borrow.outstandingPrincipal);
          const outI = num(borrow.outstandingInterest);
          const totalRemaining = addMoney(outP, outI);
          if (totalRemaining <= 0) throw new Error('ALREADY_SETTLED');
          if (d.amount > addMoney(totalRemaining, 0.01)) {
            throw new Error(`AMOUNT_EXCEEDS_OUTSTANDING:${moneyStr(totalRemaining)}`);
          }

          const iAlloc = d.interestAllocation !== undefined ? Math.min(outI, d.interestAllocation) : Math.min(outI, d.amount);
          const pAlloc = d.principalAllocation !== undefined ? Math.min(outP, d.principalAllocation) : Math.min(outP, subMoney(d.amount, iAlloc));

          const [payment] = await tx
            .insert(payments)
            .values({
              userId,
              direction: 'paid',
              borrowingAccountId: borrow.id,
              scheduleId: d.scheduleId ?? null,
              amount: moneyStr(d.amount),
              principalAllocation: moneyStr(pAlloc),
              interestAllocation: moneyStr(iAlloc),
              advanceAllocation: '0.00',
              paymentDate: d.paymentDate,
              paymentMethod: d.paymentMethod,
              reference: d.reference ?? null,
              notes: d.notes ?? null,
              idempotencyKey: idemKey ?? null,
            })
            .returning();

          const openScheds = await tx
            .select()
            .from(paymentSchedules)
            .where(and(eq(paymentSchedules.borrowingAccountId, borrow.id), eq(paymentSchedules.userId, userId)))
            .orderBy(asc(paymentSchedules.installmentNumber));

          let remainingToApply = d.amount;
          for (const s of openScheds) {
            if (remainingToApply <= 0) break;
            if (['paid', 'waived', 'skipped', 'cancelled'].includes(s.status)) continue;
            const due = subMoney(num(s.scheduledAmount), num(s.actualPaidAmount));
            if (due <= 0) continue;
            const applyNow = Math.min(due, remainingToApply);
            const newPaid = addMoney(num(s.actualPaidAmount), applyNow);
            await tx
              .update(paymentSchedules)
              .set({
                actualPaidAmount: moneyStr(newPaid),
                actualPaymentDate: d.paymentDate,
                status: newPaid >= subMoney(num(s.scheduledAmount), 0.01) ? 'paid' : 'partial',
                updatedAt: new Date(),
              })
              .where(eq(paymentSchedules.id, s.id));
            remainingToApply = subMoney(remainingToApply, applyNow);
          }

          const newOutP = Math.max(0, subMoney(outP, pAlloc));
          const newOutI = Math.max(0, subMoney(outI, iAlloc));
          const nextPending = openScheds.find((s) => !['paid', 'waived', 'skipped', 'cancelled'].includes(s.status));
          const [updatedBorrow] = await tx
            .update(borrowingAccounts)
            .set({
              principalRepaid: moneyStr(addMoney(num(borrow.principalRepaid), pAlloc)),
              interestPaid: moneyStr(addMoney(num(borrow.interestPaid), iAlloc)),
              totalRepaid: moneyStr(addMoney(num(borrow.totalRepaid), d.amount)),
              outstandingPrincipal: moneyStr(newOutP),
              outstandingInterest: moneyStr(newOutI),
              nextDueDate: addMoney(newOutP, newOutI) <= 0.01 ? null : nextPending?.scheduledDate ?? borrow.nextDueDate,
              status: addMoney(newOutP, newOutI) <= 0.01 ? 'completed' : 'active',
              updatedAt: new Date(),
            })
            .where(eq(borrowingAccounts.id, borrow.id))
            .returning();

          if (pAlloc > 0) {
            await recordLedgerTransaction(tx, {
              userId,
              txnDate: d.paymentDate,
              txnType: 'borrowing_repayment',
              direction: 'out',
              amount: pAlloc,
              category: 'Borrowing Repayment',
              counterparty: borrow.lenderName,
              description: `Repaid principal for ${borrow.accountCode} to ${borrow.lenderName}`,
              paymentMethod: d.paymentMethod,
              reference: d.reference || borrow.accountCode,
              sourceTable: 'payments',
              sourceId: payment.id,
              entries: [
                { account: 'payable', entryType: 'debit', amount: pAlloc },
                { account: 'cash', entryType: 'credit', amount: pAlloc },
              ],
            });
          }
          if (iAlloc > 0) {
            await recordLedgerTransaction(tx, {
              userId,
              txnDate: d.paymentDate,
              txnType: 'interest_paid',
              direction: 'out',
              amount: iAlloc,
              category: 'Interest Paid',
              counterparty: borrow.lenderName,
              description: `Interest paid for ${borrow.accountCode} to ${borrow.lenderName}`,
              paymentMethod: d.paymentMethod,
              reference: d.reference || borrow.accountCode,
              sourceTable: 'payments',
              sourceId: payment.id,
              entries: [
                { account: 'interest_expense', entryType: 'debit', amount: iAlloc },
                { account: 'cash', entryType: 'credit', amount: iAlloc },
              ],
            });
          }

          await recordAuditLog(tx, {
            userId,
            action: 'payment_paid',
            entityType: 'payment',
            entityId: payment.id,
            summary: `Paid ${moneyStr(d.amount)} (P: ${moneyStr(pAlloc)}, I: ${moneyStr(iAlloc)}) on ${borrow.accountCode}`,
          });

          return { payment, account: updatedBorrow, advanceCredited: 0 };
        }
      })();
      await recomputeDailySnapshot(tx, userId, d.paymentDate);

      const responseBody = {
        success: true,
        data: result,
        message:
          result.advanceCredited > 0
            ? `Payment recorded! Excess ₹${moneyStr(result.advanceCredited)} saved as advance credit.`
            : 'Payment recorded and verified',
        savedAt: new Date().toISOString(),
        requestId: reqId,
      };
      if (idemKey) {
        await storeIdempotencyResponse(tx, userId, idemKey, 'POST /payments', 201, responseBody);
      }
      return responseBody;
    });

    res.status(201).json(txResult);
  } catch (err: any) {
    if (err?.message === 'LOAN_NOT_FOUND') return fail(res, 'NOT_FOUND', 'Lending account not found', 404);
    if (err?.message === 'BORROW_NOT_FOUND') return fail(res, 'NOT_FOUND', 'Borrowing account not found', 404);
    if (err?.message === 'ALREADY_SETTLED') return fail(res, 'ALREADY_SETTLED', 'This account is already fully settled', 409);
    if (err?.message?.startsWith('AMOUNT_EXCEEDS_OUTSTANDING:')) {
      return fail(res, 'EXCEEDS_BALANCE', `Amount exceeds remaining balance of ${err.message.split(':')[1]}`, 400);
    }
    handleDbError(res, err, 'Payment could not be processed. No changes were confirmed.');
  }
});

// Immutable reversal of a payment (reverses schedule allocations + advance credit safely)
router.post('/payments/:id/reverse', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'Payment reversal';
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid payment ID');

  try {
    const out = await db.transaction(async (tx) => {
      const userId = req.dbUserId!;
      const [orig] = await tx
        .select()
        .from(payments)
        .where(and(eq(payments.id, id), eq(payments.userId, userId)))
        .limit(1);
      if (!orig) throw new Error('NOT_FOUND');
      if (orig.isReversed) throw new Error('ALREADY_REVERSED');

      await tx.update(payments).set({ isReversed: true }).where(eq(payments.id, orig.id));

      const today = todayInTimezone();
      const [reversal] = await tx
        .insert(payments)
        .values({
          userId,
          direction: orig.direction === 'received' ? 'paid' : 'received',
          lendingAccountId: orig.lendingAccountId,
          borrowingAccountId: orig.borrowingAccountId,
          customerId: orig.customerId,
          scheduleId: orig.scheduleId,
          amount: orig.amount,
          principalAllocation: orig.principalAllocation,
          interestAllocation: orig.interestAllocation,
          advanceAllocation: orig.advanceAllocation,
          paymentDate: today,
          paymentMethod: orig.paymentMethod,
          reference: orig.reference ? `REV-${orig.reference}` : `REV-${orig.id}`,
          notes: reason,
          reversalOfPaymentId: orig.id,
        })
        .returning();

      // Reverse payment allocations on individual installments
      const allocs = await tx
        .select()
        .from(paymentAllocations)
        .where(and(eq(paymentAllocations.paymentId, orig.id), eq(paymentAllocations.userId, userId)));

      for (const a of allocs) {
        if (!a.scheduleId) continue;
        const [sched] = await tx
          .select()
          .from(paymentSchedules)
          .where(eq(paymentSchedules.id, a.scheduleId))
          .limit(1);
        if (sched) {
          const revAmt = addMoney(num(a.principalAmount), num(a.interestAmount));
          const newPaid = Math.max(0, subMoney(num(sched.actualPaidAmount), revAmt));
          const newSt =
            newPaid <= 0
              ? sched.scheduledDate < today
                ? 'overdue'
                : 'pending'
              : toPaise(newPaid) >= toPaise(sched.scheduledAmount)
                ? 'paid'
                : 'partial';
          await tx
            .update(paymentSchedules)
            .set({
              actualPaidAmount: moneyStr(newPaid),
              status: newSt,
              updatedAt: new Date(),
            })
            .where(eq(paymentSchedules.id, sched.id));
        }
      }

      if (orig.lendingAccountId) {
        const [loan] = await tx
          .select()
          .from(lendingAccounts)
          .where(and(eq(lendingAccounts.id, orig.lendingAccountId), eq(lendingAccounts.userId, userId)))
          .limit(1);
        if (loan) {
          const nextTotalReceived = Math.max(0, subMoney(num(loan.totalReceived), num(orig.amount)));
          const nextAdvanceCredit = Math.max(0, subMoney(num(loan.advanceCredit), num(orig.advanceAllocation)));
          await tx
            .update(lendingAccounts)
            .set({
              principalRepaid: moneyStr(Math.max(0, subMoney(num(loan.principalRepaid), num(orig.principalAllocation)))),
              interestCollected: moneyStr(Math.max(0, subMoney(num(loan.interestCollected), num(orig.interestAllocation)))),
              totalReceived: moneyStr(nextTotalReceived),
              advanceCredit: moneyStr(nextAdvanceCredit),
              outstandingPrincipal: moneyStr(addMoney(num(loan.outstandingPrincipal), num(orig.principalAllocation))),
              outstandingInterest: moneyStr(addMoney(num(loan.outstandingInterest), num(orig.interestAllocation))),
              status: !loan.isActive ? 'inactive' : nextTotalReceived > 0 ? 'partially_repaid' : 'active',
              updatedAt: new Date(),
            })
            .where(and(eq(lendingAccounts.id, loan.id), eq(lendingAccounts.userId, userId)));
        }
      } else if (orig.borrowingAccountId) {
        const [borrow] = await tx
          .select()
          .from(borrowingAccounts)
          .where(and(eq(borrowingAccounts.id, orig.borrowingAccountId), eq(borrowingAccounts.userId, userId)))
          .limit(1);
        if (borrow) {
          await tx
            .update(borrowingAccounts)
            .set({
              principalRepaid: moneyStr(Math.max(0, subMoney(num(borrow.principalRepaid), num(orig.principalAllocation)))),
              interestPaid: moneyStr(Math.max(0, subMoney(num(borrow.interestPaid), num(orig.interestAllocation)))),
              totalRepaid: moneyStr(Math.max(0, subMoney(num(borrow.totalRepaid), num(orig.amount)))),
              outstandingPrincipal: moneyStr(addMoney(num(borrow.outstandingPrincipal), num(orig.principalAllocation))),
              outstandingInterest: moneyStr(addMoney(num(borrow.outstandingInterest), num(orig.interestAllocation))),
              status: 'active',
              updatedAt: new Date(),
            })
            .where(and(eq(borrowingAccounts.id, borrow.id), eq(borrowingAccounts.userId, userId)));
        }
      }

      await tx
        .update(transactions)
        .set({ status: 'reversed', updatedAt: new Date() })
        .where(and(eq(transactions.sourceTable, 'payments'), eq(transactions.sourceId, orig.id), eq(transactions.userId, userId)));

      await recordLedgerTransaction(tx, {
        userId,
        txnDate: today,
        txnType: 'reversal',
        direction: orig.direction === 'received' ? 'out' : 'in',
        amount: num(orig.amount),
        category: 'Reversal',
        description: `Reversal of payment #${orig.id}: ${reason}`,
        paymentMethod: orig.paymentMethod,
        sourceTable: 'payments',
        sourceId: reversal.id,
        isReversal: true,
        entries: [
          { account: 'cash', entryType: orig.direction === 'received' ? 'credit' : 'debit', amount: num(orig.amount) },
          { account: orig.lendingAccountId ? 'receivable' : 'payable', entryType: orig.direction === 'received' ? 'debit' : 'credit', amount: num(orig.amount) },
        ],
      });

      await recordAuditLog(tx, {
        userId,
        action: 'payment_reversed',
        entityType: 'payment',
        entityId: orig.id,
        summary: `Reversed payment #${orig.id} (${moneyStr(orig.amount)}, advance=${moneyStr(orig.advanceAllocation)}): ${reason}`,
      });

      return reversal;
    });
    ok(res, out, 'Payment reversed with audit record');
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return fail(res, 'NOT_FOUND', 'Payment not found', 404);
    if (err?.message === 'ALREADY_REVERSED') return fail(res, 'ALREADY_REVERSED', 'Payment has already been reversed', 409);
    console.error('POST /payments/:id/reverse failed:', err);
    fail(res, 'DB_ERROR', 'Failed to reverse payment', 500);
  }
});

// --- Collections & Schedules ---
router.get('/collections', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const today = todayInTimezone();
    const [scheds, loans, borrows, custs] = await Promise.all([
      db.select().from(paymentSchedules).where(eq(paymentSchedules.userId, userId)).orderBy(asc(paymentSchedules.scheduledDate), asc(paymentSchedules.installmentNumber)),
      db.select().from(lendingAccounts).where(and(eq(lendingAccounts.userId, userId), eq(lendingAccounts.isArchived, false))),
      db.select().from(borrowingAccounts).where(and(eq(borrowingAccounts.userId, userId), eq(borrowingAccounts.isArchived, false))),
      db.select().from(customers).where(eq(customers.userId, userId)),
    ]);

    const custMap = new Map(custs.map((c) => [c.id, c.name]));
    const loanMap = new Map(loans.map((l) => [l.id, l]));
    const borrowMap = new Map(borrows.map((b) => [b.id, b]));

    const items = scheds
      .filter((s) => (s.lendingAccountId && loanMap.has(s.lendingAccountId)) || (s.borrowingAccountId && borrowMap.has(s.borrowingAccountId)))
      .map((s) => {
        const isLending = s.lendingAccountId !== null;
        const loan = s.lendingAccountId ? loanMap.get(s.lendingAccountId) : null;
        const borrow = s.borrowingAccountId ? borrowMap.get(s.borrowingAccountId) : null;
        const remaining = Math.max(0, subMoney(num(s.scheduledAmount), num(s.actualPaidAmount)));
        const calendarStatus = computeCalendarStatus(s, today);
        let status = s.status;
        if (['pending', 'partial'].includes(status) && s.scheduledDate < today && remaining > 0) {
          status = 'overdue';
        }
        return {
          ...s,
          kind: isLending ? 'collection' : 'payable',
          accountCode: loan?.accountCode ?? borrow?.accountCode ?? '',
          counterpartyName: isLending ? custMap.get(s.customerId ?? -1) ?? 'Customer' : borrow?.lenderName ?? 'Lender',
          frequency: loan?.collectionFrequency ?? borrow?.paymentFrequency ?? 'monthly',
          remainingAmount: remaining,
          status,
          calendarStatus,
          daysDiff: calendarDaysDiff(today, s.scheduledDate),
        };
      });

    const carryovers = loans
      .filter((l) => l.status !== 'completed' && l.status !== 'cancelled' && l.isActive)
      .map((l) => {
        const loanScheds = scheds.filter((s) => s.lendingAccountId === l.id);
        const co = computeMissedCarryover(loanScheds);
        return {
          lendingAccountId: l.id,
          accountCode: l.accountCode,
          customerName: custMap.get(l.customerId) ?? 'Customer',
          ...co,
        };
      })
      .filter((c) => c.missedCount > 0);

    ok(res, { items, carryovers, today });
  } catch (err) {
    console.error('GET /collections failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load collection schedules', 500);
  }
});

router.put('/collections/:id/status', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    status: z.enum(['pending', 'skipped', 'rescheduled', 'waived', 'cancelled']),
    scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    notes: z.string().max(400).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
    return fail(res, 'VALIDATION_ERROR', 'Invalid schedule update');
  }
  try {
    const updates: Record<string, any> = { status: parsed.data.status, updatedAt: new Date() };
    if (parsed.data.scheduledDate) updates.scheduledDate = parsed.data.scheduledDate;
    if (parsed.data.notes !== undefined) updates.notes = parsed.data.notes;

    const [updated] = await db
      .update(paymentSchedules)
      .set(updates)
      .where(and(eq(paymentSchedules.id, id), eq(paymentSchedules.userId, req.dbUserId!)))
      .returning();
    if (!updated) return fail(res, 'NOT_FOUND', 'Schedule item not found', 404);
    await recordAuditLog(db, {
      userId: req.dbUserId!,
      action: 'schedule_updated',
      entityType: 'payment_schedule',
      entityId: id,
      summary: `Updated schedule #${id} status to ${parsed.data.status}`,
    });
    ok(res, updated, 'Schedule updated');
  } catch (err) {
    console.error('PUT /collections/:id/status failed:', err);
    fail(res, 'DB_ERROR', 'Failed to update schedule', 500);
  }
});

// --- Receivables & Payables Control Centre ---
router.get('/receivables-payables', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const today = todayInTimezone();
    const [loans, borrows, custs, scheds] = await Promise.all([
      db.select().from(lendingAccounts).where(and(eq(lendingAccounts.userId, userId), eq(lendingAccounts.isArchived, false), ne(lendingAccounts.status, 'cancelled'))),
      db.select().from(borrowingAccounts).where(and(eq(borrowingAccounts.userId, userId), eq(borrowingAccounts.isArchived, false))),
      db.select().from(customers).where(eq(customers.userId, userId)),
      db.select().from(paymentSchedules).where(eq(paymentSchedules.userId, userId)),
    ]);

    const custMap = new Map(custs.map((c) => [c.id, c.name]));

    const receivables = loans
      .filter((l) => addMoney(num(l.outstandingPrincipal), num(l.outstandingInterest)) > 0)
      .map((l) => {
        const next = scheds
          .filter((s) => s.lendingAccountId === l.id && !['paid', 'waived', 'skipped', 'cancelled'].includes(s.status))
          .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate))[0];
        const dueDate = next?.scheduledDate ?? l.expectedCompletionDate;
        const daysRem = dueDate ? calendarDaysDiff(today, dueDate) : null;
        return {
          id: l.id,
          customerId: l.customerId,
          accountCode: l.accountCode,
          name: custMap.get(l.customerId) ?? 'Customer',
          originalAmount: num(l.principalAmount),
          targetAmount: num(l.totalRepaymentTarget),
          settledAmount: num(l.totalReceived),
          remainingAmount: addMoney(num(l.outstandingPrincipal), num(l.outstandingInterest)),
          interestAmount: num(l.outstandingInterest),
          dueDate,
          daysRemaining: daysRem,
          weeksRemaining: daysRem !== null ? Math.ceil(daysRem / 7) : null,
          monthsRemaining: daysRem !== null ? Math.round((daysRem / 30.44) * 10) / 10 : null,
          status: !l.isActive ? 'inactive' : daysRem !== null && daysRem < 0 ? 'overdue' : 'active',
          updatedAt: l.updatedAt,
        };
      });

    const payables = borrows
      .filter((b) => addMoney(num(b.outstandingPrincipal), num(b.outstandingInterest)) > 0)
      .map((b) => {
        const next = scheds
          .filter((s) => s.borrowingAccountId === b.id && !['paid', 'waived', 'skipped', 'cancelled'].includes(s.status))
          .sort((a, b2) => a.scheduledDate.localeCompare(b2.scheduledDate))[0];
        const dueDate = next?.scheduledDate ?? b.nextDueDate;
        const daysRem = dueDate ? calendarDaysDiff(today, dueDate) : null;
        return {
          id: b.id,
          accountCode: b.accountCode,
          name: b.lenderName,
          originalAmount: num(b.borrowedAmount),
          targetAmount: num(b.totalPayableTarget),
          settledAmount: num(b.totalRepaid),
          remainingAmount: addMoney(num(b.outstandingPrincipal), num(b.outstandingInterest)),
          interestAmount: num(b.outstandingInterest),
          dueDate,
          daysRemaining: daysRem,
          weeksRemaining: daysRem !== null ? Math.ceil(daysRem / 7) : null,
          monthsRemaining: daysRem !== null ? Math.round((daysRem / 30.44) * 10) / 10 : null,
          status: daysRem !== null && daysRem < 0 ? 'overdue' : 'active',
          updatedAt: b.updatedAt,
        };
      });

    ok(res, {
      receivables,
      payables,
      totalReceivable: receivables.reduce((a, r) => addMoney(a, r.remainingAmount), 0),
      totalPayable: payables.reduce((a, p) => addMoney(a, p.remainingAmount), 0),
    });
  } catch (err) {
    console.error('GET /receivables-payables failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load receivables and payables', 500);
  }
});

export default router;
