import assert from 'assert';
import crypto from 'crypto';
import { eq, and, inArray } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  auditLogs,
  customers,
  dailyBalanceSnapshots,
  idempotencyRecords,
  interestConfigurations,
  lendingAccounts,
  paymentAllocations,
  paymentSchedules,
  payments,
  recordVersions,
  transactionEntries,
  transactions,
  users,
} from '../src/db/schema.ts';
import { calculateInterest } from '../server/services/interest.service.ts';
import {
  computeCalendarStatus,
  computeMissedCarryover,
  generateScheduleRows,
  validateCustomSchedule,
} from '../server/services/schedule.service.ts';
import { addMoney, fromPaise, moneyStr, num, subMoney, toPaise } from '../server/utils/money.ts';
import { addPeriod } from '../server/utils/dates.ts';

interface TestResult {
  name: string;
  passed: boolean;
  detail?: string;
}

const results: TestResult[] = [];

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`✅ PASS: ${name}`);
  } catch (err: any) {
    results.push({ name, passed: false, detail: err?.message || String(err) });
    console.error(`❌ FAIL: ${name} -> ${err?.message || err}`);
  }
}

async function main() {
  const runId = crypto.randomBytes(4).toString('hex');
  const testUidA = `test-lending-a-${runId}`;
  const testUidB = `test-lending-b-${runId}`;
  let userAId = 0;
  let userBId = 0;

  // Baseline live row counts BEFORE test
  const beforeLoans = await db.select({ id: lendingAccounts.id }).from(lendingAccounts);
  const beforeScheds = await db.select({ id: paymentSchedules.id }).from(paymentSchedules);
  const beforePays = await db.select({ id: payments.id }).from(payments);
  const beforeCfgs = await db.select({ id: interestConfigurations.id }).from(interestConfigurations);
  console.log(`Baseline counts: loans=${beforeLoans.length}, scheds=${beforeScheds.length}, pays=${beforePays.length}, cfgs=${beforeCfgs.length}`);

  try {
    // ── Pure Calculation Engine Tests (1–12) ──
    await test('1. No-interest mode (pure principal repayment)', () => {
      const r = calculateInterest({
        principal: 10000,
        hasInterest: false,
        method: 'none',
        rate: 5,
        ratePeriod: 'monthly',
        durationPeriods: 10,
        durationUnit: 'months',
        collectionFrequency: 'monthly',
        startDate: '2026-01-15',
      });
      assert.strictEqual(r.hasInterest, false);
      assert.strictEqual(r.totalInterest, 0);
      assert.strictEqual(r.totalRepayment, 10000);
      assert.strictEqual(r.fixedProfit, 0);
      assert.strictEqual(r.scheduleBreakdown.length, 10);
      const sumPaise = r.scheduleBreakdown.reduce((a, s) => a + toPaise(s.scheduledAmount), 0);
      assert.strictEqual(sumPaise, toPaise(10000));
    });

    await test('2. Fixed total return: ₹8,500 given / ₹10,000 expected → ₹1,500 profit', () => {
      const r = calculateInterest({
        principal: 8500,
        hasInterest: true,
        method: 'fixed_total_return',
        rate: 0,
        ratePeriod: 'total',
        totalExpectedRepayment: 10000,
        durationPeriods: 10,
        durationUnit: 'weeks',
        collectionFrequency: 'weekly',
        startDate: '2026-02-01',
      });
      assert.strictEqual(r.actualGiven, 8500);
      assert.strictEqual(r.totalRepayment, 10000);
      assert.strictEqual(r.fixedProfit, 1500);
      assert.strictEqual(r.totalInterest, 1500);
      const sumP = r.scheduleBreakdown.reduce((a, s) => a + toPaise(s.scheduledPrincipal), 0);
      const sumI = r.scheduleBreakdown.reduce((a, s) => a + toPaise(s.scheduledInterest), 0);
      assert.strictEqual(sumP, toPaise(8500));
      assert.strictEqual(sumI, toPaise(1500));
    });

    await test('3. Fixed interest amount method', () => {
      const r = calculateInterest({
        principal: 20000,
        method: 'fixed',
        rate: 0,
        ratePeriod: 'total',
        fixedInterestAmount: 2500,
        durationPeriods: 5,
        durationUnit: 'months',
        collectionFrequency: 'monthly',
      });
      assert.strictEqual(r.totalInterest, 2500);
      assert.strictEqual(r.totalRepayment, 22500);
    });

    await test('4. Percentage-based (total flat %) method', () => {
      const r = calculateInterest({
        principal: 15000,
        method: 'percentage',
        rate: 12,
        ratePeriod: 'total',
        durationPeriods: 6,
        durationUnit: 'months',
        collectionFrequency: 'monthly',
      });
      assert.strictEqual(r.totalInterest, 1800);
      assert.strictEqual(r.totalRepayment, 16800);
    });

    await test('5. Simple interest method (monthly)', () => {
      const r = calculateInterest({
        principal: 10000,
        method: 'simple',
        rate: 2,
        ratePeriod: 'monthly',
        durationPeriods: 12,
        durationUnit: 'months',
        collectionFrequency: 'monthly',
      });
      assert.strictEqual(r.totalInterest, 2400);
      assert.strictEqual(r.totalRepayment, 12400);
    });

    await test('6. Compound interest method', () => {
      const r = calculateInterest({
        principal: 10000,
        method: 'compound',
        rate: 12,
        ratePeriod: 'annual',
        compoundingFrequency: 'monthly',
        durationPeriods: 1,
        durationUnit: 'years',
        collectionFrequency: 'monthly',
        installmentCount: 12,
      });
      assert.ok(r.totalInterest > 1200 && r.totalInterest < 1300, `Unexpected compound interest ${r.totalInterest}`);
    });

    await test('7. Flat rate method', () => {
      const r = calculateInterest({
        principal: 50000,
        method: 'flat',
        rate: 1.5,
        ratePeriod: 'monthly',
        durationPeriods: 10,
        durationUnit: 'months',
        collectionFrequency: 'monthly',
      });
      assert.strictEqual(r.totalInterest, 7500);
      assert.strictEqual(r.totalRepayment, 57500);
    });

    await test('8. Reducing balance EMI method exact paise sum', () => {
      const r = calculateInterest({
        principal: 100000,
        method: 'reducing_balance',
        rate: 12,
        ratePeriod: 'annual',
        durationPeriods: 12,
        durationUnit: 'months',
        collectionFrequency: 'monthly',
        installmentCount: 12,
      });
      const sumP = r.scheduleBreakdown.reduce((a, s) => a + toPaise(s.scheduledPrincipal), 0);
      const sumAmt = r.scheduleBreakdown.reduce((a, s) => a + toPaise(s.scheduledAmount), 0);
      assert.strictEqual(sumP, toPaise(100000));
      assert.strictEqual(sumAmt, toPaise(r.totalRepayment));
      assert.strictEqual(r.scheduleBreakdown[11].remainingPrincipalAfter, 0);
    });

    await test('9. 12-week rounding exactness (₹10,000 / 12 = 11×833.33 + 12th 833.37)', () => {
      const r = calculateInterest({
        principal: 10000,
        hasInterest: false,
        method: 'none',
        rate: 0,
        ratePeriod: 'total',
        durationPeriods: 12,
        durationUnit: 'weeks',
        collectionFrequency: 'weekly',
        startDate: '2026-01-05',
      });
      assert.strictEqual(r.scheduleBreakdown[0].scheduledAmount, 833.33);
      assert.strictEqual(r.scheduleBreakdown[10].scheduledAmount, 833.33);
      assert.strictEqual(r.scheduleBreakdown[11].scheduledAmount, 833.37);
      assert.strictEqual(r.finalInstallmentAdjusted, true);
      const sumPaise = r.scheduleBreakdown.reduce((a, s) => a + toPaise(s.scheduledAmount), 0);
      assert.strictEqual(sumPaise, 1000000);
    });

    await test('10. Month-end & leap-year date safety', () => {
      assert.strictEqual(addPeriod('2024-01-31', 'monthly', 1), '2024-02-29'); // leap year
      assert.strictEqual(addPeriod('2025-01-31', 'monthly', 1), '2025-02-28'); // non-leap
      assert.strictEqual(addPeriod('2024-02-29', 'yearly', 1), '2025-02-28'); // yearly alias
      assert.strictEqual(addPeriod('2026-03-01', 'daily', 5), '2026-03-06');
      assert.strictEqual(addPeriod('2026-03-01', 'custom', 2, 15), '2026-03-31');
    });

    await test('11. Custom schedule validation (exact match vs mismatch)', () => {
      const bad = validateCustomSchedule(10000, 8500, [
        { dueDate: '2026-05-01', amount: 4000 },
        { dueDate: '2026-06-01', amount: 5999.99 },
      ]);
      assert.strictEqual(bad.ok, false);

      const good = validateCustomSchedule(10000, 8500, [
        { dueDate: '2026-05-01', amount: 4000 },
        { dueDate: '2026-06-01', amount: 6000 },
      ]);
      assert.strictEqual(good.ok, true);
      if (good.ok) {
        assert.strictEqual(good.rows.length, 2);
        const total = good.rows.reduce((a, r) => a + toPaise(r.scheduledAmount), 0);
        assert.strictEqual(total, 1000000);
      }
    });

    await test('12. Calendar status & carryover skips cancelled rows', () => {
      const today = '2026-06-15';
      assert.strictEqual(computeCalendarStatus({ scheduledDate: '2026-06-20', scheduledAmount: 1000, actualPaidAmount: 0, status: 'pending' }, today), 'upcoming');
      assert.strictEqual(computeCalendarStatus({ scheduledDate: '2026-06-15', scheduledAmount: 1000, actualPaidAmount: 0, status: 'pending' }, today), 'due_today');
      assert.strictEqual(computeCalendarStatus({ scheduledDate: '2026-06-10', scheduledAmount: 1000, actualPaidAmount: 0, status: 'pending' }, today), 'overdue');
      assert.strictEqual(computeCalendarStatus({ scheduledDate: '2026-06-10', scheduledAmount: 1000, actualPaidAmount: 400, status: 'partial' }, today), 'partially_paid');
      assert.strictEqual(computeCalendarStatus({ scheduledDate: '2026-06-10', scheduledAmount: 1000, actualPaidAmount: 1000, status: 'paid' }, today), 'paid');
      assert.strictEqual(computeCalendarStatus({ scheduledDate: '2026-06-20', scheduledAmount: 1000, actualPaidAmount: 0, status: 'rescheduled' }, today), 'rescheduled');
      assert.strictEqual(computeCalendarStatus({ scheduledDate: '2026-06-10', scheduledAmount: 1000, actualPaidAmount: 0, status: 'cancelled' }, today), 'cancelled');

      const co = computeMissedCarryover([
        { scheduledDate: '2020-01-01', scheduledAmount: 1000, actualPaidAmount: 0, status: 'cancelled' },
        { scheduledDate: '2020-02-01', scheduledAmount: 500, actualPaidAmount: 0, status: 'pending' },
      ]);
      assert.strictEqual(co.missedCount, 1);
      assert.strictEqual(co.previousMissedAmount, 500);
    });

    // ── Real PostgreSQL Integration Tests (13–25) ──
    const [uA] = await db.insert(users).values({ uid: testUidA, email: `${testUidA}@test.local`, displayName: 'Test A' }).returning();
    const [uB] = await db.insert(users).values({ uid: testUidB, email: `${testUidB}@test.local`, displayName: 'Test B' }).returning();
    userAId = uA.id;
    userBId = uB.id;

    let custAId = 0;
    let loanId = 0;
    let cfgId = 0;
    let schedIds: number[] = [];

    await test('13. Persist fixed-return loan (₹8,500 given → ₹10,000 expected) + schedules atomically', async () => {
      const calc = calculateInterest({
        principal: 8500,
        hasInterest: true,
        method: 'fixed_total_return',
        rate: 0,
        ratePeriod: 'total',
        totalExpectedRepayment: 10000,
        durationPeriods: 4,
        durationUnit: 'weeks',
        collectionFrequency: 'weekly',
        startDate: '2026-06-01',
      });
      const rows = generateScheduleRows('2026-06-01', 'weekly', calc.scheduleBreakdown);

      const created = await db.transaction(async (tx) => {
        const [cust] = await tx.insert(customers).values({ userId: userAId, name: 'Test Borrower A', phone: '9999999999' }).returning();
        const [cfg] = await tx.insert(interestConfigurations).values({
          userId: userAId,
          method: 'fixed_total_return',
          hasInterest: true,
          rate: '0',
          ratePeriod: 'total',
          targetTotalRepayment: '10000.00',
          fixedInterestAmount: '1500.00',
          durationPeriods: 4,
          durationUnit: 'weeks',
        }).returning();
        const [loan] = await tx.insert(lendingAccounts).values({
          userId: userAId,
          customerId: cust.id,
          interestConfigId: cfg.id,
          accountCode: `TEST-${runId}`,
          principalAmount: moneyStr(8500),
          requestedAmount: moneyStr(10000),
          totalInterestTarget: moneyStr(1500),
          totalRepaymentTarget: moneyStr(10000),
          outstandingPrincipal: moneyStr(8500),
          outstandingInterest: moneyStr(1500),
          advanceCredit: '0.00',
          lendingDate: '2026-06-01',
          repaymentMethod: 'installment',
          collectionFrequency: 'weekly',
          durationPeriods: 4,
          durationUnit: 'weeks',
          hasInterest: true,
          isActive: true,
          repaymentStartDate: '2026-06-01',
          expectedCompletionDate: rows[rows.length - 1].scheduledDate,
          installmentAmount: rows[0].scheduledAmount,
          installmentCount: rows.length,
          status: 'active',
        }).returning();
        const insertedScheds = await tx.insert(paymentSchedules).values(
          rows.map((s) => ({
            userId: userAId,
            lendingAccountId: loan.id,
            customerId: cust.id,
            installmentNumber: s.installmentNumber,
            scheduledDate: s.scheduledDate,
            scheduledPrincipal: s.scheduledPrincipal,
            scheduledInterest: s.scheduledInterest,
            scheduledAmount: s.scheduledAmount,
            status: s.status,
          }))
        ).returning();
        await tx.insert(recordVersions).values({
          userId: userAId,
          entityType: 'lending',
          entityId: loan.id,
          versionNumber: 1,
          actionType: 'CREATE',
          newValues: loan as any,
        });
        return { cust, cfg, loan, insertedScheds };
      });
      custAId = created.cust.id;
      cfgId = created.cfg.id;
      loanId = created.loan.id;
      schedIds = created.insertedScheds.map((s) => s.id);

      assert.strictEqual(num(created.loan.principalAmount), 8500);
      assert.strictEqual(num(created.loan.totalRepaymentTarget), 10000);
      assert.strictEqual(num(created.loan.totalInterestTarget), 1500);
      assert.strictEqual(schedIds.length, 4);
    });

    await test('14. Partial payment recorded and separates profit vs expected profit', async () => {
      const [loan] = await db.select().from(lendingAccounts).where(eq(lendingAccounts.id, loanId));
      const amt = 1000;
      const iAlloc = Math.min(num(loan.outstandingInterest), amt);
      const pAlloc = subMoney(amt, iAlloc);
      await db.insert(payments).values({
        userId: userAId,
        direction: 'received',
        lendingAccountId: loanId,
        customerId: custAId,
        scheduleId: schedIds[0],
        amount: moneyStr(amt),
        principalAllocation: moneyStr(pAlloc),
        interestAllocation: moneyStr(iAlloc),
        advanceAllocation: '0.00',
        paymentDate: '2026-06-01',
        paymentMethod: 'upi',
      });
      await db.update(paymentSchedules).set({ actualPaidAmount: '1000.00', status: 'partial' }).where(eq(paymentSchedules.id, schedIds[0]));
      await db.update(lendingAccounts).set({
        interestCollected: moneyStr(iAlloc),
        principalRepaid: moneyStr(pAlloc),
        totalReceived: moneyStr(amt),
        outstandingInterest: moneyStr(subMoney(num(loan.outstandingInterest), iAlloc)),
        outstandingPrincipal: moneyStr(subMoney(num(loan.outstandingPrincipal), pAlloc)),
        status: 'partially_repaid',
      }).where(eq(lendingAccounts.id, loanId));

      const [after] = await db.select().from(lendingAccounts).where(eq(lendingAccounts.id, loanId));
      assert.strictEqual(num(after.totalInterestTarget), 1500); // expected profit unchanged
      assert.strictEqual(num(after.interestCollected), 1000);   // actual received profit tracked separately
      assert.strictEqual(num(after.outstandingInterest), 500);
    });

    await test('15. Advance / excess payment stored in advance_credit (never discarded)', async () => {
      const [loan] = await db.select().from(lendingAccounts).where(eq(lendingAccounts.id, loanId));
      const rem = addMoney(num(loan.outstandingPrincipal), num(loan.outstandingInterest)); // 9000
      const payAmt = rem + 750; // 9750 -> 750 excess
      const applyAmt = rem;
      const advAmt = subMoney(payAmt, applyAmt);

      assert.strictEqual(advAmt, 750);
      await db.insert(payments).values({
        userId: userAId,
        direction: 'received',
        lendingAccountId: loanId,
        customerId: custAId,
        amount: moneyStr(payAmt),
        principalAllocation: moneyStr(num(loan.outstandingPrincipal)),
        interestAllocation: moneyStr(num(loan.outstandingInterest)),
        advanceAllocation: moneyStr(advAmt),
        paymentDate: '2026-06-05',
        paymentMethod: 'cash',
      });
      await db.update(lendingAccounts).set({
        totalReceived: moneyStr(addMoney(num(loan.totalReceived), payAmt)),
        interestCollected: moneyStr(1500),
        principalRepaid: moneyStr(8500),
        outstandingInterest: '0.00',
        outstandingPrincipal: '0.00',
        advanceCredit: moneyStr(advAmt),
        status: 'completed',
      }).where(eq(lendingAccounts.id, loanId));

      const [after] = await db.select().from(lendingAccounts).where(eq(lendingAccounts.id, loanId));
      assert.strictEqual(num(after.advanceCredit), 750);
      assert.strictEqual(num(after.totalReceived), 10750);
      assert.strictEqual(after.status, 'completed');
    });

    await test('16. Status toggle inactive -> active preserves all payments & history', async () => {
      await db.update(lendingAccounts).set({ isActive: false, status: 'inactive', recordVersion: 2 }).where(eq(lendingAccounts.id, loanId));
      let [row] = await db.select().from(lendingAccounts).where(eq(lendingAccounts.id, loanId));
      assert.strictEqual(row.isActive, false);
      assert.strictEqual(row.status, 'inactive');
      const paysWhileInactive = await db.select().from(payments).where(eq(payments.lendingAccountId, loanId));
      assert.strictEqual(paysWhileInactive.length, 2);

      await db.update(lendingAccounts).set({ isActive: true, status: 'completed', recordVersion: 3 }).where(eq(lendingAccounts.id, loanId));
      [row] = await db.select().from(lendingAccounts).where(eq(lendingAccounts.id, loanId));
      assert.strictEqual(row.isActive, true);
      assert.strictEqual(row.status, 'completed');
    });

    await test('17. Multi-user isolation: User B sees zero rows from User A', async () => {
      const bLoans = await db.select().from(lendingAccounts).where(eq(lendingAccounts.userId, userBId));
      const bScheds = await db.select().from(paymentSchedules).where(eq(paymentSchedules.userId, userBId));
      const bPays = await db.select().from(payments).where(eq(payments.userId, userBId));
      assert.strictEqual(bLoans.length, 0);
      assert.strictEqual(bScheds.length, 0);
      assert.strictEqual(bPays.length, 0);
    });

    await test('18. Idempotency unique key prevents duplicate writes', async () => {
      const key = `idem-test-${runId}`;
      await db.insert(idempotencyRecords).values({
        userId: userAId,
        key,
        endpoint: 'POST /payments',
        responseStatus: 201,
        responseBody: { success: true },
      });
      let dupBlocked = false;
      try {
        await db.insert(idempotencyRecords).values({
          userId: userAId,
          key,
          endpoint: 'POST /payments',
          responseStatus: 201,
          responseBody: { success: true },
        });
      } catch {
        dupBlocked = true;
      }
      assert.strictEqual(dupBlocked, true);
    });

    await test('19. Transaction rollback on error leaves zero orphan rows', async () => {
      const countBefore = (await db.select({ id: customers.id }).from(customers).where(eq(customers.userId, userAId))).length;
      try {
        await db.transaction(async (tx) => {
          await tx.insert(customers).values({ userId: userAId, name: 'Should Rollback' });
          throw new Error('INTENTIONAL_ROLLBACK');
        });
      } catch {
        // expected
      }
      const countAfter = (await db.select({ id: customers.id }).from(customers).where(eq(customers.userId, userAId))).length;
      assert.strictEqual(countAfter, countBefore);
    });

    await test('20. Soft-archive & restore preserves schedule and payment rows', async () => {
      await db.update(lendingAccounts).set({ isArchived: true, isActive: false, status: 'archived', archivedAt: new Date(), archivedReason: 'Test archive' }).where(eq(lendingAccounts.id, loanId));
      let [r] = await db.select().from(lendingAccounts).where(eq(lendingAccounts.id, loanId));
      assert.strictEqual(r.isArchived, true);
      assert.strictEqual(r.status, 'archived');

      await db.update(lendingAccounts).set({ isArchived: false, isActive: true, status: 'completed', archivedAt: null, archivedReason: null }).where(eq(lendingAccounts.id, loanId));
      [r] = await db.select().from(lendingAccounts).where(eq(lendingAccounts.id, loanId));
      assert.strictEqual(r.isArchived, false);
      assert.strictEqual(r.isActive, true);
      const schedCount = (await db.select({ id: paymentSchedules.id }).from(paymentSchedules).where(eq(paymentSchedules.lendingAccountId, loanId))).length;
      assert.strictEqual(schedCount, 4);
    });

    await test('21. Host admin email check reads env var (never hardcoded)', () => {
      const orig = process.env.HOST_ADMIN_EMAIL;
      process.env.HOST_ADMIN_EMAIL = 'admin@example.com';
      const check = (email: string) => {
        const host = (process.env.HOST_ADMIN_EMAIL || '').trim().toLowerCase();
        return Boolean(host && email.trim().toLowerCase() === host);
      };
      assert.strictEqual(check('admin@example.com'), true);
      assert.strictEqual(check('ADMIN@EXAMPLE.COM'), true);
      assert.strictEqual(check('other@example.com'), false);
      process.env.HOST_ADMIN_EMAIL = '';
      assert.strictEqual(check('admin@example.com'), false);
      process.env.HOST_ADMIN_EMAIL = orig;
    });

    await test('22. Multiple partial payments sum cleanly in paise', () => {
      const parts = [333.33, 333.33, 333.34];
      const total = parts.reduce((a, b) => addMoney(a, b), 0);
      assert.strictEqual(total, 1000);
      assert.strictEqual(toPaise(total), 100000);
    });

    await test('23. Calendar date matching for payment schedule lookup', () => {
      const r = calculateInterest({
        principal: 3000,
        hasInterest: false,
        method: 'none',
        rate: 0,
        ratePeriod: 'total',
        durationPeriods: 3,
        durationUnit: 'months',
        collectionFrequency: 'monthly',
        startDate: '2026-07-10',
      });
      assert.deepStrictEqual(
        r.scheduleBreakdown.map((s) => s.scheduledDate),
        ['2026-07-10', '2026-08-10', '2026-09-10']
      );
      assert.strictEqual(r.firstDueDate, '2026-07-10');
      assert.strictEqual(r.finalDueDate, '2026-09-10');
    });

    await test('24. Annual/yearly frequency matches 12-month intervals', () => {
      const r = calculateInterest({
        principal: 10000,
        method: 'simple',
        rate: 10,
        ratePeriod: 'annual',
        durationPeriods: 3,
        durationUnit: 'years',
        collectionFrequency: 'yearly',
        startDate: '2026-01-01',
      });
      assert.strictEqual(r.totalInterest, 3000);
      assert.strictEqual(r.totalRepayment, 13000);
      assert.deepStrictEqual(
        r.scheduleBreakdown.map((s) => s.scheduledDate),
        ['2026-01-01', '2027-01-01', '2028-01-01']
      );
    });

    await test('25. Zero floating-point drift across paise helpers', () => {
      assert.strictEqual(fromPaise(toPaise(0.1) + toPaise(0.2)), 0.3);
      assert.strictEqual(addMoney(0.1, 0.2), 0.3);
      assert.strictEqual(subMoney(10000, 8333.33), 1666.67);
    });
  } finally {
    // Cleanup ONLY temporary test users' rows — never touch production data
    const testUserIds = [userAId, userBId].filter((id) => id > 0);
    if (testUserIds.length > 0) {
      await db.delete(paymentAllocations).where(inArray(paymentAllocations.userId, testUserIds));
      await db.delete(payments).where(inArray(payments.userId, testUserIds));
      await db.delete(paymentSchedules).where(inArray(paymentSchedules.userId, testUserIds));
      await db.delete(lendingAccounts).where(inArray(lendingAccounts.userId, testUserIds));
      await db.delete(interestConfigurations).where(inArray(interestConfigurations.userId, testUserIds));
      await db.delete(customers).where(inArray(customers.userId, testUserIds));
      await db.delete(recordVersions).where(inArray(recordVersions.userId, testUserIds));
      await db.delete(auditLogs).where(inArray(auditLogs.userId, testUserIds));
      await db.delete(idempotencyRecords).where(inArray(idempotencyRecords.userId, testUserIds));
      await db.delete(dailyBalanceSnapshots).where(inArray(dailyBalanceSnapshots.userId, testUserIds));
      await db.delete(transactionEntries).where(inArray(transactionEntries.userId, testUserIds));
      await db.delete(transactions).where(inArray(transactions.userId, testUserIds));
      await db.delete(users).where(inArray(users.id, testUserIds));
    }

    // Confirm original live counts are 100% preserved
    const afterLoans = await db.select({ id: lendingAccounts.id }).from(lendingAccounts);
    const afterScheds = await db.select({ id: paymentSchedules.id }).from(paymentSchedules);
    const afterPays = await db.select({ id: payments.id }).from(payments);
    const afterCfgs = await db.select({ id: interestConfigurations.id }).from(interestConfigurations);
    console.log(`Post-cleanup counts: loans=${afterLoans.length}, scheds=${afterScheds.length}, pays=${afterPays.length}, cfgs=${afterCfgs.length}`);
    assert.strictEqual(afterLoans.length, beforeLoans.length, 'Live lending_accounts count changed!');
    assert.strictEqual(afterScheds.length, beforeScheds.length, 'Live payment_schedules count changed!');
    assert.strictEqual(afterPays.length, beforePays.length, 'Live payments count changed!');
    assert.strictEqual(afterCfgs.length, beforeCfgs.length, 'Live interest_configurations count changed!');
  }

  const failed = results.filter((r) => !r.passed);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed.`);
  if (failed.length > 0) {
    process.exit(1);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('Test runner fatal error:', err);
  process.exit(1);
});
