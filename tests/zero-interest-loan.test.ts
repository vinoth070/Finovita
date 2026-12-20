import assert from 'assert';
import crypto from 'crypto';
import { eq } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import {
  customers,
  interestConfigurations,
  lendingAccounts,
  paymentAllocations,
  paymentSchedules,
  payments,
  users,
} from '../src/db/schema.ts';
import {
  calculateInterest,
  type CollectionFrequency,
  type DurationUnit,
} from '../server/services/interest.service.ts';
import { generateScheduleRows } from '../server/services/schedule.service.ts';
import { fromPaise, moneyStr, num, toPaise } from '../server/utils/money.ts';

export interface ZeroInterestLoanSimulationInput {
  borrowerName: string;
  principalAmount: number;
  durationPeriods: number;
  durationUnit: DurationUnit;
  collectionFrequency: CollectionFrequency;
  lendingDate: string;
  /** Optional accidental non-zero rate to verify zero-interest override */
  attemptedRate?: number;
  payments?: Array<{ amount: number; paymentDate: string; notes?: string }>;
}

export interface ZeroInterestLoanSimulationStep {
  paymentAmount: number;
  paymentDate: string;
  appliedToPrincipal: number;
  appliedToInterest: number;
  advanceCreditAdded: number;
  cumulativePaid: number;
  cumulativeAdvanceCredit: number;
  remainingAmount: number;
  status: 'active' | 'partially_repaid' | 'completed';
}

export interface ZeroInterestLoanSimulationResult {
  payload: {
    newCustomerName: string;
    principalAmount: number;
    hasInterest: false;
    interestMethod: 'none';
    interestRate: number;
    totalExpectedRepayment: number;
    durationPeriods: number;
    durationUnit: DurationUnit;
    collectionFrequency: CollectionFrequency;
    lendingDate: string;
  };
  calculation: ReturnType<typeof calculateInterest>;
  initialRemainingAmount: number;
  finalRemainingAmount: number;
  totalPaid: number;
  principalRepaid: number;
  interestCollected: number;
  advanceCredit: number;
  status: 'active' | 'partially_repaid' | 'completed';
  steps: ZeroInterestLoanSimulationStep[];
}

/**
 * Reusable helper simulating creation of a zero-interest loan using FINOVITA's
 * advanced lending form payload and verifying exact paise-level remaining balances
 * across zero, partial, full, and overpayment sequences.
 */
export function simulateZeroInterestLoan(
  input: ZeroInterestLoanSimulationInput
): ZeroInterestLoanSimulationResult {
  const payload = {
    newCustomerName: input.borrowerName,
    principalAmount: input.principalAmount,
    hasInterest: false as const,
    interestMethod: 'none' as const,
    interestRate: 0,
    totalExpectedRepayment: input.principalAmount,
    durationPeriods: input.durationPeriods,
    durationUnit: input.durationUnit,
    collectionFrequency: input.collectionFrequency,
    lendingDate: input.lendingDate,
  };

  const calculation = calculateInterest({
    principal: payload.principalAmount,
    hasInterest: payload.hasInterest,
    method: payload.interestMethod,
    rate: input.attemptedRate ?? 0,
    ratePeriod: 'monthly',
    totalExpectedRepayment: payload.totalExpectedRepayment,
    durationPeriods: payload.durationPeriods,
    durationUnit: payload.durationUnit,
    collectionFrequency: payload.collectionFrequency,
    startDate: payload.lendingDate,
  });

  let remainingPaise = toPaise(calculation.totalRepayment);
  let principalRepaidPaise = 0;
  let totalPaidPaise = 0;
  let advanceCreditPaise = 0;
  const steps: ZeroInterestLoanSimulationStep[] = [];

  for (const p of input.payments ?? []) {
    const payPaise = Math.max(0, toPaise(p.amount));
    const appliedPrincipalPaise = Math.min(payPaise, remainingPaise);
    const excessPaise = Math.max(0, payPaise - appliedPrincipalPaise);

    remainingPaise -= appliedPrincipalPaise;
    principalRepaidPaise += appliedPrincipalPaise;
    totalPaidPaise += payPaise;
    advanceCreditPaise += excessPaise;

    const status: 'active' | 'partially_repaid' | 'completed' =
      remainingPaise <= 0 ? 'completed' : totalPaidPaise > 0 ? 'partially_repaid' : 'active';

    steps.push({
      paymentAmount: fromPaise(payPaise),
      paymentDate: p.paymentDate,
      appliedToPrincipal: fromPaise(appliedPrincipalPaise),
      appliedToInterest: 0,
      advanceCreditAdded: fromPaise(excessPaise),
      cumulativePaid: fromPaise(totalPaidPaise),
      cumulativeAdvanceCredit: fromPaise(advanceCreditPaise),
      remainingAmount: fromPaise(remainingPaise),
      status,
    });
  }

  const finalStatus: 'active' | 'partially_repaid' | 'completed' =
    remainingPaise <= 0 ? 'completed' : totalPaidPaise > 0 ? 'partially_repaid' : 'active';

  return {
    payload,
    calculation,
    initialRemainingAmount: calculation.totalRepayment,
    finalRemainingAmount: fromPaise(remainingPaise),
    totalPaid: fromPaise(totalPaidPaise),
    principalRepaid: fromPaise(principalRepaidPaise),
    interestCollected: 0,
    advanceCredit: fromPaise(advanceCreditPaise),
    status: finalStatus,
    steps,
  };
}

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
    console.log(`PASS: ${name}`);
  } catch (err: any) {
    results.push({ name, passed: false, detail: err?.message || String(err) });
    console.error(`FAIL: ${name} -> ${err?.message || err}`);
  }
}

async function runTests() {
  // 1. Pure calculation tests matching the advanced lending form
  await test('Equal-split zero-interest loan (₹12,000 / 12 months)', () => {
    const sim = simulateZeroInterestLoan({
      borrowerName: 'Test Borrower Equal',
      principalAmount: 12000,
      durationPeriods: 12,
      durationUnit: 'months',
      collectionFrequency: 'monthly',
      lendingDate: '2026-01-10',
    });
    assert.strictEqual(sim.calculation.hasInterest, false);
    assert.strictEqual(sim.calculation.rate, 0);
    assert.strictEqual(sim.calculation.totalInterest, 0);
    assert.strictEqual(sim.calculation.totalRepayment, 12000);
    assert.strictEqual(sim.calculation.installmentAmount, 1000);
    assert.strictEqual(sim.calculation.finalInstallmentAmount, 1000);
    assert.strictEqual(sim.initialRemainingAmount, 12000);
    assert.strictEqual(sim.finalRemainingAmount, 12000);
    assert.strictEqual(sim.status, 'active');
  });

  await test('Zero-interest overrides accidental non-zero rate input', () => {
    const sim = simulateZeroInterestLoan({
      borrowerName: 'Test Override',
      principalAmount: 15000,
      durationPeriods: 6,
      durationUnit: 'months',
      collectionFrequency: 'monthly',
      lendingDate: '2026-02-01',
      attemptedRate: 4.5,
    });
    assert.strictEqual(sim.calculation.method, 'none');
    assert.strictEqual(sim.calculation.rate, 0);
    assert.strictEqual(sim.calculation.annualEquivalentRate, 0);
    assert.strictEqual(sim.calculation.totalInterest, 0);
    assert.strictEqual(sim.calculation.totalRepayment, 15000);
    assert.strictEqual(sim.initialRemainingAmount, 15000);
  });

  await test('Paise-exact final installment reconciliation (₹10,000 / 3 months)', () => {
    const sim = simulateZeroInterestLoan({
      borrowerName: 'Test Rounding',
      principalAmount: 10000,
      durationPeriods: 3,
      durationUnit: 'months',
      collectionFrequency: 'monthly',
      lendingDate: '2026-03-01',
    });
    const sumPaise = sim.calculation.scheduleBreakdown.reduce(
      (acc, row) => acc + toPaise(row.scheduledAmount),
      0
    );
    assert.strictEqual(sumPaise, toPaise(10000));
    assert.strictEqual(sim.calculation.installmentAmount, 3333.33);
    assert.strictEqual(sim.calculation.finalInstallmentAmount, 3333.34);
    assert.strictEqual(sim.calculation.finalInstallmentAdjusted, true);
    assert.ok(sim.calculation.scheduleBreakdown.every((r) => r.scheduledInterest === 0));
  });

  await test('Partial & multiple payments accurately reduce remaining balance', () => {
    const sim = simulateZeroInterestLoan({
      borrowerName: 'Test Partial Sequence',
      principalAmount: 12000,
      durationPeriods: 6,
      durationUnit: 'months',
      collectionFrequency: 'monthly',
      lendingDate: '2026-01-01',
      payments: [
        { amount: 2500, paymentDate: '2026-02-01' },
        { amount: 3250.5, paymentDate: '2026-03-01' },
        { amount: 1249.5, paymentDate: '2026-04-01' },
      ],
    });
    assert.strictEqual(sim.steps[0].remainingAmount, 9500);
    assert.strictEqual(sim.steps[1].remainingAmount, 6249.5);
    assert.strictEqual(sim.steps[2].remainingAmount, 5000);
    assert.strictEqual(sim.principalRepaid, 7000);
    assert.strictEqual(sim.interestCollected, 0);
    assert.strictEqual(sim.advanceCredit, 0);
    assert.strictEqual(sim.finalRemainingAmount, 5000);
    assert.strictEqual(sim.status, 'partially_repaid');
  });

  await test('Exact settlement & overpayment advance credit handling', () => {
    const settled = simulateZeroInterestLoan({
      borrowerName: 'Test Full Settlement',
      principalAmount: 8000,
      durationPeriods: 4,
      durationUnit: 'months',
      collectionFrequency: 'monthly',
      lendingDate: '2026-01-01',
      payments: [
        { amount: 3000, paymentDate: '2026-02-01' },
        { amount: 5000, paymentDate: '2026-03-01' },
      ],
    });
    assert.strictEqual(settled.finalRemainingAmount, 0);
    assert.strictEqual(settled.advanceCredit, 0);
    assert.strictEqual(settled.status, 'completed');

    const overpaid = simulateZeroInterestLoan({
      borrowerName: 'Test Overpayment',
      principalAmount: 10000,
      durationPeriods: 5,
      durationUnit: 'months',
      collectionFrequency: 'monthly',
      lendingDate: '2026-01-01',
      payments: [
        { amount: 4000, paymentDate: '2026-02-01' },
        { amount: 7500, paymentDate: '2026-03-01' },
      ],
    });
    assert.strictEqual(overpaid.finalRemainingAmount, 0);
    assert.strictEqual(overpaid.principalRepaid, 10000);
    assert.strictEqual(overpaid.advanceCredit, 1500);
    assert.strictEqual(overpaid.status, 'completed');
  });

  // 2. Real PostgreSQL persistence & cleanup test
  const runId = crypto.randomBytes(4).toString('hex');
  const testUid = `test-zero-int-${runId}`;
  let testUserId: number | null = null;

  const beforeLoans = (await db.select({ id: lendingAccounts.id }).from(lendingAccounts)).length;
  const beforeScheds = (await db.select({ id: paymentSchedules.id }).from(paymentSchedules)).length;
  const beforePays = (await db.select({ id: payments.id }).from(payments)).length;
  const beforeCfgs = (await db.select({ id: interestConfigurations.id }).from(interestConfigurations)).length;

  try {
    await test('PostgreSQL round-trip: zero-interest loan commit, partial payment, overpayment & balance verification', async () => {
      const sim = simulateZeroInterestLoan({
        borrowerName: `Zero Int Test ${runId}`,
        principalAmount: 10000,
        durationPeriods: 4,
        durationUnit: 'months',
        collectionFrequency: 'monthly',
        lendingDate: '2026-05-01',
      });

      const [u] = await db
        .insert(users)
        .values({ uid: testUid, email: `${testUid}@example.test`, displayName: 'Zero Int QA' })
        .returning({ id: users.id });
      testUserId = u.id;

      const [cust] = await db
        .insert(customers)
        .values({ userId: testUserId, name: sim.payload.newCustomerName })
        .returning({ id: customers.id });

      const [cfg] = await db
        .insert(interestConfigurations)
        .values({
          userId: testUserId,
          method: 'none',
          hasInterest: false,
          rate: '0.0000',
          ratePeriod: 'monthly',
          durationPeriods: sim.payload.durationPeriods,
          durationUnit: sim.payload.durationUnit,
          targetTotalRepayment: moneyStr(sim.calculation.totalRepayment),
        })
        .returning({ id: interestConfigurations.id });

      const [loan] = await db
        .insert(lendingAccounts)
        .values({
          userId: testUserId,
          customerId: cust.id,
          interestConfigId: cfg.id,
          accountCode: `ZINT-${runId}`,
          principalAmount: moneyStr(sim.payload.principalAmount),
          requestedAmount: moneyStr(sim.payload.principalAmount),
          hasInterest: false,
          totalInterestTarget: '0.00',
          totalRepaymentTarget: moneyStr(sim.calculation.totalRepayment),
          lendingDate: sim.payload.lendingDate,
          durationPeriods: sim.payload.durationPeriods,
          durationUnit: sim.payload.durationUnit,
          collectionFrequency: sim.payload.collectionFrequency,
          repaymentStartDate: sim.payload.lendingDate,
          expectedCompletionDate: sim.calculation.finalDueDate,
          installmentCount: sim.calculation.installmentCount,
          installmentAmount: moneyStr(sim.calculation.installmentAmount),
          outstandingPrincipal: moneyStr(sim.payload.principalAmount),
          outstandingInterest: '0.00',
          principalRepaid: '0.00',
          interestCollected: '0.00',
          totalReceived: '0.00',
          advanceCredit: '0.00',
          status: 'active',
        })
        .returning();

      const schedRows = generateScheduleRows(
        sim.payload.lendingDate,
        sim.payload.collectionFrequency,
        sim.calculation.scheduleBreakdown
      );

      await db.insert(paymentSchedules).values(
        schedRows.map((s) => ({
          userId: testUserId!,
          lendingAccountId: loan.id,
          installmentNumber: s.installmentNumber,
          scheduledDate: s.scheduledDate,
          scheduledPrincipal: s.scheduledPrincipal,
          scheduledInterest: '0.00',
          scheduledAmount: s.scheduledAmount,
          actualPaidAmount: '0.00',
          status: 'pending',
        }))
      );

      // Verify initial DB state
      const [persistedInitial] = await db
        .select()
        .from(lendingAccounts)
        .where(eq(lendingAccounts.id, loan.id));
      assert.strictEqual(persistedInitial.hasInterest, false);
      assert.strictEqual(num(persistedInitial.totalInterestTarget), 0);
      assert.strictEqual(
        num(persistedInitial.outstandingPrincipal) + num(persistedInitial.outstandingInterest),
        10000
      );

      // Apply partial payment of ₹3,500
      const [pay1] = await db
        .insert(payments)
        .values({
          userId: testUserId,
          lendingAccountId: loan.id,
          customerId: cust.id,
          direction: 'received',
          paymentDate: '2026-06-01',
          amount: '3500.00',
          principalAllocation: '3500.00',
          interestAllocation: '0.00',
          advanceAllocation: '0.00',
          paymentMethod: 'upi',
        })
        .returning();

      await db.insert(paymentAllocations).values({
        userId: testUserId,
        paymentId: pay1.id,
        principalAmount: '3500.00',
        interestAmount: '0.00',
      });

      await db
        .update(lendingAccounts)
        .set({
          principalRepaid: '3500.00',
          totalReceived: '3500.00',
          outstandingPrincipal: '6500.00',
          outstandingInterest: '0.00',
          status: 'partially_repaid',
        })
        .where(eq(lendingAccounts.id, loan.id));

      const [afterPartial] = await db
        .select()
        .from(lendingAccounts)
        .where(eq(lendingAccounts.id, loan.id));
      assert.strictEqual(
        num(afterPartial.outstandingPrincipal) + num(afterPartial.outstandingInterest),
        6500
      );

      // Apply overpaying final payment of ₹7,000 (₹6,500 clears remaining, ₹500 to advanceCredit)
      await db.insert(payments).values({
        userId: testUserId,
        lendingAccountId: loan.id,
        customerId: cust.id,
        direction: 'received',
        paymentDate: '2026-07-01',
        amount: '7000.00',
        principalAllocation: '6500.00',
        interestAllocation: '0.00',
        advanceAllocation: '500.00',
        paymentMethod: 'cash',
      });

      await db
        .update(lendingAccounts)
        .set({
          principalRepaid: '10000.00',
          totalReceived: '10500.00',
          outstandingPrincipal: '0.00',
          outstandingInterest: '0.00',
          advanceCredit: '500.00',
          status: 'completed',
        })
        .where(eq(lendingAccounts.id, loan.id));

      const [afterOverpay] = await db
        .select()
        .from(lendingAccounts)
        .where(eq(lendingAccounts.id, loan.id));
      assert.strictEqual(
        num(afterOverpay.outstandingPrincipal) + num(afterOverpay.outstandingInterest),
        0
      );
      assert.strictEqual(num(afterOverpay.advanceCredit), 500);
      assert.strictEqual(afterOverpay.status, 'completed');
    });
  } finally {
    if (testUserId !== null) {
      await db.delete(paymentAllocations).where(eq(paymentAllocations.userId, testUserId));
      await db.delete(payments).where(eq(payments.userId, testUserId));
      await db.delete(paymentSchedules).where(eq(paymentSchedules.userId, testUserId));
      await db.delete(lendingAccounts).where(eq(lendingAccounts.userId, testUserId));
      await db.delete(interestConfigurations).where(eq(interestConfigurations.userId, testUserId));
      await db.delete(customers).where(eq(customers.userId, testUserId));
      await db.delete(users).where(eq(users.id, testUserId));
    }
  }

  const afterLoans = (await db.select({ id: lendingAccounts.id }).from(lendingAccounts)).length;
  const afterScheds = (await db.select({ id: paymentSchedules.id }).from(paymentSchedules)).length;
  const afterPays = (await db.select({ id: payments.id }).from(payments)).length;
  const afterCfgs = (await db.select({ id: interestConfigurations.id }).from(interestConfigurations)).length;

  await test('Live PostgreSQL row counts completely unchanged after cleanup', () => {
    assert.strictEqual(afterLoans, beforeLoans);
    assert.strictEqual(afterScheds, beforeScheds);
    assert.strictEqual(afterPays, beforePays);
    assert.strictEqual(afterCfgs, beforeCfgs);
  });

  const failed = results.filter((r) => !r.passed);
  console.log(
    `\nSummary: ${results.length - failed.length}/${results.length} passed (live counts: loans=${afterLoans}, scheds=${afterScheds}, pays=${afterPays}, cfgs=${afterCfgs})`
  );

  await pool.end().catch(() => {});
  if (failed.length > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Test runner fatal error:', err);
  process.exit(1);
});
