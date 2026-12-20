import crypto from 'crypto';
import { Router } from 'express';
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../src/db/index.ts';
import {
  borrowingAccounts,
  customers,
  idempotencyRecords,
  interestConfigurations,
  lendingAccounts,
  paymentAllocations,
  paymentSchedules,
  payments,
  transactions,
} from '../../src/db/schema.ts';
import { requireAuth, type AuthRequest } from '../../src/middleware/auth.ts';
import { calculateInterest } from '../services/interest.service.ts';
import { computeMissedCarryover, generateScheduleRows } from '../services/schedule.service.ts';
import {
  findIdempotencyResponse,
  recomputeDailySnapshot,
  recordAuditLog,
  recordLedgerTransaction,
  recordVersionSnapshot,
  storeIdempotencyResponse,
} from '../services/ledger.service.ts';
import { addMoney, moneyStr, num, safePercent, subMoney } from '../utils/money.ts';
import { addPeriod, calendarDaysDiff, todayInTimezone } from '../utils/dates.ts';
import { fail, failValidation, getIdemKey, handleDbError, ok } from '../utils/http.ts';

const router = Router();
router.use(requireAuth);

// --- Interest Calculator Preview ---
const interestPreviewSchema = z.object({
  principal: z.number().positive(),
  method: z.enum(['simple', 'compound', 'flat', 'reducing_balance', 'fixed']),
  rate: z.number().nonnegative().default(0),
  ratePeriod: z.enum(['daily', 'weekly', 'monthly', 'annual']).default('monthly'),
  compoundingFrequency: z.enum(['daily', 'weekly', 'monthly', 'quarterly', 'annual']).optional(),
  calculationBasis: z.enum(['30_360', 'actual_365', 'exact_periods']).optional(),
  fixedInterestAmount: z.number().nonnegative().optional(),
  durationPeriods: z.number().int().positive().max(600),
  durationUnit: z.enum(['days', 'weeks', 'months', 'years']),
  collectionFrequency: z.enum(['daily', 'weekly', 'monthly', 'custom']),
  installmentCount: z.number().int().positive().max(600).optional(),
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
        (s) => s.customerId === c.id && s.lendingAccountId !== null && !['paid', 'waived', 'skipped'].includes(s.status)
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
    // Archive rather than destroying payment history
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

// --- Lending ---
const lendingSchema = z.object({
  customerId: z.number().int().positive().optional(),
  newCustomerName: z.string().trim().min(1).max(120).optional(),
  newCustomerPhone: z.string().trim().max(30).optional().nullable(),
  newCustomerAddress: z.string().trim().max(300).optional().nullable(),
  principalAmount: z.number().positive(),
  lendingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  interestMethod: z.enum(['simple', 'compound', 'flat', 'reducing_balance', 'fixed']).default('simple'),
  interestRate: z.number().nonnegative().default(0),
  interestRatePeriod: z.enum(['daily', 'weekly', 'monthly', 'annual']).default('monthly'),
  compoundingFrequency: z.enum(['daily', 'weekly', 'monthly', 'quarterly', 'annual']).default('monthly'),
  calculationBasis: z.enum(['30_360', 'actual_365', 'exact_periods']).default('30_360'),
  fixedInterestAmount: z.number().nonnegative().optional(),
  durationPeriods: z.number().int().positive().max(600).default(12),
  durationUnit: z.enum(['days', 'weeks', 'months', 'years']).default('months'),
  repaymentMethod: z.enum(['installment', 'lump_sum', 'interest_only']).default('installment'),
  collectionFrequency: z.enum(['daily', 'weekly', 'monthly', 'custom']).default('monthly'),
  customIntervalDays: z.number().int().positive().optional().nullable(),
  repaymentStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  installmentCount: z.number().int().positive().max(600).optional(),
  paymentMethod: z.enum(['cash', 'upi', 'bank_transfer', 'card', 'cheque', 'other']).default('cash'),
  notes: z.string().max(600).optional().nullable(),
});

router.get('/lending', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const [loans, custs, configs, scheds] = await Promise.all([
      db.select().from(lendingAccounts).where(and(eq(lendingAccounts.userId, userId), eq(lendingAccounts.isArchived, false))).orderBy(desc(lendingAccounts.lendingDate), desc(lendingAccounts.id)),
      db.select().from(customers).where(eq(customers.userId, userId)),
      db.select().from(interestConfigurations).where(eq(interestConfigurations.userId, userId)),
      db.select().from(paymentSchedules).where(eq(paymentSchedules.userId, userId)),
    ]);

    const custMap = new Map(custs.map((c) => [c.id, c]));
    const cfgMap = new Map(configs.map((cfg) => [cfg.id, cfg]));
    const today = todayInTimezone();

    const rows = loans.map((l) => {
      const loanScheds = scheds
        .filter((s) => s.lendingAccountId === l.id)
        .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));
      const pendingScheds = loanScheds.filter((s) => !['paid', 'waived', 'skipped'].includes(s.status));
      const nextDueDate = pendingScheds[0]?.scheduledDate ?? null;
      const carryover = computeMissedCarryover(loanScheds);
      const remainingTotal = addMoney(num(l.outstandingPrincipal), num(l.outstandingInterest));
      const status = remainingTotal <= 0 ? 'completed' : carryover.missedCount > 0 ? 'overdue' : l.status;

      return {
        ...l,
        status,
        customerName: custMap.get(l.customerId)?.name ?? 'Unknown',
        customerPhone: custMap.get(l.customerId)?.phone ?? null,
        interestConfig: cfgMap.get(l.interestConfigId) ?? null,
        remainingTotal,
        completionPercent: safePercent(num(l.totalReceived), num(l.totalRepaymentTarget)),
        nextDueDate,
        daysRemaining: nextDueDate ? calendarDaysDiff(today, nextDueDate) : null,
        remainingInstallments: pendingScheds.length,
        carryover,
      };
    });

    ok(res, rows);
  } catch (err) {
    console.error('GET /lending failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load lending accounts', 500);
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

      const instCount =
        d.repaymentMethod === 'lump_sum'
          ? 1
          : d.installmentCount || d.durationPeriods;

      const calc = calculateInterest({
        principal: d.principalAmount,
        method: d.interestMethod,
        rate: d.interestRate,
        ratePeriod: d.interestRatePeriod,
        compoundingFrequency: d.compoundingFrequency,
        calculationBasis: d.calculationBasis,
        fixedInterestAmount: d.fixedInterestAmount,
        durationPeriods: d.durationPeriods,
        durationUnit: d.durationUnit,
        collectionFrequency: d.collectionFrequency,
        installmentCount: instCount,
      });

      const [cfg] = await tx
        .insert(interestConfigurations)
        .values({
          userId,
          method: d.interestMethod,
          rate: String(d.interestRate),
          ratePeriod: d.interestRatePeriod,
          compoundingFrequency: d.compoundingFrequency,
          calculationBasis: d.calculationBasis,
          fixedInterestAmount: d.fixedInterestAmount !== undefined ? moneyStr(d.fixedInterestAmount) : null,
          durationPeriods: d.durationPeriods,
          durationUnit: d.durationUnit,
        })
        .returning();

      const scheduleRows = generateScheduleRows(
        d.repaymentStartDate,
        d.collectionFrequency,
        calc.scheduleBreakdown,
        d.customIntervalDays
      );
      const expectedCompletionDate = scheduleRows[scheduleRows.length - 1]?.scheduledDate ?? addPeriod(d.repaymentStartDate, d.collectionFrequency, Math.max(0, instCount - 1), d.customIntervalDays);
      const accountCode = `LND-${d.lendingDate.replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const [loan] = await tx
        .insert(lendingAccounts)
        .values({
          userId,
          customerId: customerId!,
          interestConfigId: cfg.id,
          accountCode,
          principalAmount: moneyStr(calc.principal),
          totalInterestTarget: moneyStr(calc.totalInterest),
          totalRepaymentTarget: moneyStr(calc.totalRepayment),
          outstandingPrincipal: moneyStr(calc.principal),
          outstandingInterest: moneyStr(calc.totalInterest),
          lendingDate: d.lendingDate,
          repaymentMethod: d.repaymentMethod,
          collectionFrequency: d.collectionFrequency,
          customIntervalDays: d.customIntervalDays ?? null,
          repaymentStartDate: d.repaymentStartDate,
          expectedCompletionDate,
          installmentAmount: moneyStr(calc.installmentAmount),
          installmentCount: calc.installmentCount,
          status: 'active',
          notes: d.notes ?? null,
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
        description: `Disbursed loan ${accountCode} to ${customerName} (${d.interestRate}% ${d.interestRatePeriod} ${d.interestMethod})`,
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
        summary: `Created lending account ${accountCode} for ${customerName}: Principal ${moneyStr(calc.principal)}, Total Target ${moneyStr(calc.totalRepayment)}`,
        metadata: { requestId: reqId },
      });

      await recomputeDailySnapshot(tx, userId, d.lendingDate);

      const resp = {
        success: true,
        data: { loan, calculation: calc },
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
    handleDbError(res, err, 'Failed to create lending account');
  }
});

// --- Borrowing (Strictly Separate) ---
const borrowingSchema = z.object({
  lenderName: z.string().trim().min(1).max(120),
  lenderPhone: z.string().trim().max(30).optional().nullable(),
  borrowedAmount: z.number().positive(),
  borrowingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  interestMethod: z.enum(['simple', 'compound', 'flat', 'reducing_balance', 'fixed']).default('simple'),
  interestRate: z.number().nonnegative().default(0),
  interestRatePeriod: z.enum(['daily', 'weekly', 'monthly', 'annual']).default('monthly'),
  fixedInterestAmount: z.number().nonnegative().optional(),
  durationPeriods: z.number().int().positive().max(600).default(12),
  durationUnit: z.enum(['days', 'weeks', 'months', 'years']).default('months'),
  paymentFrequency: z.enum(['daily', 'weekly', 'monthly', 'custom']).default('monthly'),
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
        .filter((s) => s.borrowingAccountId === b.id && !['paid', 'waived', 'skipped'].includes(s.status))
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
      const calc = calculateInterest({
        principal: d.borrowedAmount,
        method: d.interestMethod,
        rate: d.interestRate,
        ratePeriod: d.interestRatePeriod,
        fixedInterestAmount: d.fixedInterestAmount,
        durationPeriods: d.durationPeriods,
        durationUnit: d.durationUnit,
        collectionFrequency: d.paymentFrequency,
        installmentCount: d.durationPeriods,
      });

      const [cfg] = await tx
        .insert(interestConfigurations)
        .values({
          userId,
          method: d.interestMethod,
          rate: String(d.interestRate),
          ratePeriod: d.interestRatePeriod,
          fixedInterestAmount: d.fixedInterestAmount !== undefined ? moneyStr(d.fixedInterestAmount) : null,
          durationPeriods: d.durationPeriods,
          durationUnit: d.durationUnit,
        })
        .returning();

      const scheduleRows = generateScheduleRows(d.repaymentStartDate, d.paymentFrequency, calc.scheduleBreakdown);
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
          paymentFrequency: d.paymentFrequency,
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

// --- Atomic Payments (Idempotency Protected) ---
const paymentSchema = z.object({
  direction: z.enum(['received', 'paid']).default('received'),
  lendingAccountId: z.number().int().positive().optional(),
  borrowingAccountId: z.number().int().positive().optional(),
  amount: z.number().positive(),
  principalAllocation: z.number().nonnegative().optional(),
  interestAllocation: z.number().nonnegative().optional(),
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
        if (totalRemaining <= 0) throw new Error('ALREADY_SETTLED');
        if (d.amount > addMoney(totalRemaining, 0.01)) {
          throw new Error(`AMOUNT_EXCEEDS_OUTSTANDING:${moneyStr(totalRemaining)}`);
        }

        // Default allocation: interest first, then principal (standard accounting), unless explicitly specified
        let iAlloc = d.interestAllocation !== undefined ? Math.min(outI, d.interestAllocation) : Math.min(outI, d.amount);
        let pAlloc = d.principalAllocation !== undefined ? Math.min(outP, d.principalAllocation) : Math.min(outP, subMoney(d.amount, iAlloc));
        if (addMoney(iAlloc, pAlloc) < d.amount) {
          const rem = subMoney(d.amount, addMoney(iAlloc, pAlloc));
          if (outP - pAlloc >= rem) pAlloc = addMoney(pAlloc, rem);
          else iAlloc = Math.min(outI, addMoney(iAlloc, rem));
        }

        const [payment] = await tx
          .insert(payments)
          .values({
            userId,
            direction: 'received',
            lendingAccountId: loan.id,
            customerId: loan.customerId,
            amount: moneyStr(d.amount),
            principalAllocation: moneyStr(pAlloc),
            interestAllocation: moneyStr(iAlloc),
            paymentDate: d.paymentDate,
            paymentMethod: d.paymentMethod,
            reference: d.reference ?? null,
            notes: d.notes ?? null,
            idempotencyKey: idemKey ?? null,
          })
          .returning();

        // Apply payment sequentially across open schedules (FIFO)
        const openScheds = await tx
          .select()
          .from(paymentSchedules)
          .where(and(eq(paymentSchedules.lendingAccountId, loan.id), eq(paymentSchedules.userId, userId)))
          .orderBy(asc(paymentSchedules.installmentNumber));

        let remainingToApply = d.amount;
        for (const s of openScheds) {
          if (remainingToApply <= 0) break;
          if (['paid', 'waived', 'skipped'].includes(s.status)) continue;
          const due = subMoney(num(s.scheduledAmount), num(s.actualPaidAmount));
          if (due <= 0) continue;
          const applyNow = Math.min(due, remainingToApply);
          const newPaid = addMoney(num(s.actualPaidAmount), applyNow);
          const newStatus = newPaid >= subMoney(num(s.scheduledAmount), 0.01) ? 'paid' : 'partial';
          await tx
            .update(paymentSchedules)
            .set({
              actualPaidAmount: moneyStr(newPaid),
              actualPaymentDate: d.paymentDate,
              status: newStatus,
              updatedAt: new Date(),
            })
            .where(eq(paymentSchedules.id, s.id));

          await tx.insert(paymentAllocations).values({
            userId,
            paymentId: payment.id,
            scheduleId: s.id,
            principalAmount: moneyStr(Math.min(pAlloc, applyNow)),
            interestAmount: moneyStr(Math.max(0, subMoney(applyNow, Math.min(pAlloc, applyNow)))),
          });
          remainingToApply = subMoney(remainingToApply, applyNow);
        }

        const newPrincipalRepaid = addMoney(num(loan.principalRepaid), pAlloc);
        const newInterestCollected = addMoney(num(loan.interestCollected), iAlloc);
        const newTotalReceived = addMoney(num(loan.totalReceived), d.amount);
        const newOutP = Math.max(0, subMoney(outP, pAlloc));
        const newOutI = Math.max(0, subMoney(outI, iAlloc));
        const newStatus = addMoney(newOutP, newOutI) <= 0.01 ? 'completed' : 'active';

        const [updatedLoan] = await tx
          .update(lendingAccounts)
          .set({
            principalRepaid: moneyStr(newPrincipalRepaid),
            interestCollected: moneyStr(newInterestCollected),
            totalReceived: moneyStr(newTotalReceived),
            outstandingPrincipal: moneyStr(newOutP),
            outstandingInterest: moneyStr(newOutI),
            status: newStatus,
            updatedAt: new Date(),
          })
          .where(eq(lendingAccounts.id, loan.id))
          .returning();

        // Record principal repayment entry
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
            description: `Interest received for ${loan.accountCode} from ${cust?.name ?? 'Customer'}`,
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

        await recordAuditLog(tx, {
          userId,
          action: 'payment_received',
          entityType: 'payment',
          entityId: payment.id,
          summary: `Collected ${moneyStr(d.amount)} (P: ${moneyStr(pAlloc)}, I: ${moneyStr(iAlloc)}) on ${loan.accountCode}`,
        });

        return { payment, account: updatedLoan };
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
            amount: moneyStr(d.amount),
            principalAllocation: moneyStr(pAlloc),
            interestAllocation: moneyStr(iAlloc),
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
          if (['paid', 'waived', 'skipped'].includes(s.status)) continue;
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
        const nextPending = openScheds.find((s) => !['paid', 'waived', 'skipped'].includes(s.status));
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

        return { payment, account: updatedBorrow };
      }
      })();
      await recomputeDailySnapshot(tx, userId, d.paymentDate);

      const responseBody = {
        success: true,
        data: result,
        message: 'Payment recorded and verified',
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

// Immutable reversal of a payment (never silently edits/deletes history)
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
          amount: orig.amount,
          principalAllocation: orig.principalAllocation,
          interestAllocation: orig.interestAllocation,
          paymentDate: today,
          paymentMethod: orig.paymentMethod,
          reference: orig.reference ? `REV-${orig.reference}` : `REV-${orig.id}`,
          notes: reason,
          reversalOfPaymentId: orig.id,
        })
        .returning();

      if (orig.lendingAccountId) {
        const [loan] = await tx.select().from(lendingAccounts).where(and(eq(lendingAccounts.id, orig.lendingAccountId), eq(lendingAccounts.userId, userId))).limit(1);
        if (loan) {
          await tx
            .update(lendingAccounts)
            .set({
              principalRepaid: moneyStr(Math.max(0, subMoney(num(loan.principalRepaid), num(orig.principalAllocation)))),
              interestCollected: moneyStr(Math.max(0, subMoney(num(loan.interestCollected), num(orig.interestAllocation)))),
              totalReceived: moneyStr(Math.max(0, subMoney(num(loan.totalReceived), num(orig.amount)))),
              outstandingPrincipal: moneyStr(addMoney(num(loan.outstandingPrincipal), num(orig.principalAllocation))),
              outstandingInterest: moneyStr(addMoney(num(loan.outstandingInterest), num(orig.interestAllocation))),
              status: 'active',
              updatedAt: new Date(),
            })
            .where(and(eq(lendingAccounts.id, loan.id), eq(lendingAccounts.userId, userId)));
        }
      } else if (orig.borrowingAccountId) {
        const [borrow] = await tx.select().from(borrowingAccounts).where(and(eq(borrowingAccounts.id, orig.borrowingAccountId), eq(borrowingAccounts.userId, userId))).limit(1);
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

      // Mark corresponding ledger tx as reversed and append reversal entry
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
        summary: `Reversed payment #${orig.id} (${moneyStr(orig.amount)}): ${reason}`,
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
          daysDiff: calendarDaysDiff(today, s.scheduledDate),
        };
      });

    // Missed payment carryover summary per active loan
    const carryovers = loans
      .filter((l) => l.status !== 'completed')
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
    status: z.enum(['pending', 'skipped', 'rescheduled', 'waived']),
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
      db.select().from(lendingAccounts).where(and(eq(lendingAccounts.userId, userId), eq(lendingAccounts.isArchived, false))),
      db.select().from(borrowingAccounts).where(and(eq(borrowingAccounts.userId, userId), eq(borrowingAccounts.isArchived, false))),
      db.select().from(customers).where(eq(customers.userId, userId)),
      db.select().from(paymentSchedules).where(eq(paymentSchedules.userId, userId)),
    ]);

    const custMap = new Map(custs.map((c) => [c.id, c.name]));

    const receivables = loans
      .filter((l) => addMoney(num(l.outstandingPrincipal), num(l.outstandingInterest)) > 0)
      .map((l) => {
        const next = scheds
          .filter((s) => s.lendingAccountId === l.id && !['paid', 'waived', 'skipped'].includes(s.status))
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
          status: daysRem !== null && daysRem < 0 ? 'overdue' : 'active',
          updatedAt: l.updatedAt,
        };
      });

    const payables = borrows
      .filter((b) => addMoney(num(b.outstandingPrincipal), num(b.outstandingInterest)) > 0)
      .map((b) => {
        const next = scheds
          .filter((s) => s.borrowingAccountId === b.id && !['paid', 'waived', 'skipped'].includes(s.status))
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
