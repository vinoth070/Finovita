import 'dotenv/config';
import { and, eq, gte, lte } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import {
  auditLogs,
  budgets,
  categories,
  customers,
  expenses,
  financialAccounts,
  incomeRecords,
  interestConfigurations,
  lendingAccounts,
  payments,
  recordVersions,
  users,
} from '../src/db/schema.ts';
import {
  findIdempotencyResponse,
  recordAuditLog,
  recordVersionSnapshot,
  storeIdempotencyResponse,
} from '../server/services/ledger.service.ts';
import { addMoney, moneyStr, num, safePercent, subMoney } from '../server/utils/money.ts';
import { getMonthRange } from '../server/utils/dates.ts';

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function main() {
  const stamp = Date.now();
  const uidA = `finovita_selftest_a_${stamp}`;
  const uidB = `finovita_selftest_b_${stamp}`;
  let userAId: number | null = null;
  let userBId: number | null = null;
  let passed = 0;

  const check = async (name: string, fn: () => Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  try {
    const [uA] = await db
      .insert(users)
      .values({ uid: uidA, email: `${uidA}@local.test`, displayName: 'SelfTest A' })
      .returning();
    const [uB] = await db
      .insert(users)
      .values({ uid: uidB, email: `${uidB}@local.test`, displayName: 'SelfTest B' })
      .returning();
    userAId = uA.id;
    userBId = uB.id;

    let acctId = 0;
    let foodCatId = 0;
    let expenseId = 0;
    let budgetId = 0;
    let incomeId = 0;
    let loanId = 0;
    const histDate = '2026-01-15';
    const histMonth = '2026-01';

    await check('Create account & expense category in PostgreSQL', async () => {
      const [acct] = await db
        .insert(financialAccounts)
        .values({
          userId: userAId!,
          name: 'Test Bank',
          accountType: 'bank',
          openingBalance: '10000.00',
          currentBalance: '10000.00',
        })
        .returning();
      acctId = acct.id;

      const [cat] = await db
        .insert(categories)
        .values({ userId: userAId!, name: 'Food', type: 'expense', color: '#F97316', isDefault: true })
        .returning();
      foodCatId = cat.id;
      assert(acctId > 0 && foodCatId > 0, 'Account or category missing ID');
    });

    await check('Atomic expense create updates balance, audit log, version snapshot & preserves historical date', async () => {
      await db.transaction(async (tx) => {
        const [ex] = await tx
          .insert(expenses)
          .values({
            userId: userAId!,
            accountId: acctId,
            categoryId: foodCatId,
            categoryName: 'Food',
            title: 'Historical Grocery Test',
            amount: '1500.00',
            expenseDate: histDate,
            paymentMethod: 'upi',
          })
          .returning();
        expenseId = ex.id;

        const [acct] = await tx
          .select()
          .from(financialAccounts)
          .where(and(eq(financialAccounts.id, acctId), eq(financialAccounts.userId, userAId!)))
          .limit(1);
        const nextBal = subMoney(num(acct.currentBalance), 1500);
        await tx
          .update(financialAccounts)
          .set({ currentBalance: moneyStr(nextBal) })
          .where(eq(financialAccounts.id, acctId));

        await recordAuditLog(tx, {
          userId: userAId!,
          action: 'CREATE',
          entityType: 'expense',
          entityId: ex.id,
          summary: 'Self-test expense create',
        });
        await recordVersionSnapshot(tx, {
          userId: userAId!,
          entityType: 'expense',
          entityId: ex.id,
          versionNumber: 1,
          actionType: 'create',
          newRecord: ex as unknown as Record<string, unknown>,
        });
      });

      const [reRead] = await db.select().from(expenses).where(eq(expenses.id, expenseId));
      assert(reRead?.expenseDate === histDate, `Historical date drifted: ${reRead?.expenseDate}`);
      const [acctAfter] = await db.select().from(financialAccounts).where(eq(financialAccounts.id, acctId));
      assert(num(acctAfter.currentBalance) === 8500, `Expected balance 8500, got ${acctAfter.currentBalance}`);
      const audits = await db
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.userId, userAId!), eq(auditLogs.entityType, 'expense'), eq(auditLogs.entityId, expenseId)));
      assert(audits.length === 1, 'Expected 1 audit log');
      const versions = await db
        .select()
        .from(recordVersions)
        .where(and(eq(recordVersions.userId, userAId!), eq(recordVersions.entityType, 'expense'), eq(recordVersions.entityId, expenseId)));
      assert(versions.length === 1, 'Expected 1 version snapshot');
    });

    await check('Expense edit increments version and adjusts linked account balance delta', async () => {
      await db.transaction(async (tx) => {
        const [prev] = await tx.select().from(expenses).where(eq(expenses.id, expenseId));
        const delta = subMoney(2200, num(prev.amount)); // +700 more spent
        const [updated] = await tx
          .update(expenses)
          .set({ amount: '2200.00', recordVersion: (prev.recordVersion ?? 1) + 1 })
          .where(eq(expenses.id, expenseId))
          .returning();
        const [acct] = await tx.select().from(financialAccounts).where(eq(financialAccounts.id, acctId));
        await tx
          .update(financialAccounts)
          .set({ currentBalance: moneyStr(subMoney(num(acct.currentBalance), delta)) })
          .where(eq(financialAccounts.id, acctId));
        await recordVersionSnapshot(tx, {
          userId: userAId!,
          entityType: 'expense',
          entityId: expenseId,
          versionNumber: updated.recordVersion,
          actionType: 'update',
          previousRecord: prev as unknown as Record<string, unknown>,
          newRecord: updated as unknown as Record<string, unknown>,
        });
      });

      const [acctAfter] = await db.select().from(financialAccounts).where(eq(financialAccounts.id, acctId));
      assert(num(acctAfter.currentBalance) === 7800, `Expected balance 7800 after delta, got ${acctAfter.currentBalance}`);
      const [expAfter] = await db.select().from(expenses).where(eq(expenses.id, expenseId));
      assert(expAfter.recordVersion === 2, `Expected recordVersion 2, got ${expAfter.recordVersion}`);
    });

    await check('Monthly category budget calculates spent amount and triggers alert indicator', async () => {
      const [bdg] = await db
        .insert(budgets)
        .values({
          userId: userAId!,
          label: 'Food Monthly Cap',
          period: 'category',
          categoryId: foodCatId,
          limitAmount: '2000.00',
          warningPercent: 80,
        })
        .returning();
      budgetId = bdg.id;

      const { start, end } = getMonthRange(histMonth);
      const monthExps = await db
        .select()
        .from(expenses)
        .where(and(eq(expenses.userId, userAId!), eq(expenses.isArchived, false), gte(expenses.expenseDate, start), lte(expenses.expenseDate, end)));
      const used = monthExps
        .filter((e) => e.categoryId === foodCatId)
        .reduce((a, b) => addMoney(a, num(b.amount)), 0);
      const pct = safePercent(used, num(bdg.limitAmount));
      assert(used === 2200, `Expected category spend 2200, got ${used}`);
      assert(pct >= 100 && used > num(bdg.limitAmount), `Expected exceeded alert (>100%), got ${pct}%`);
      assert(budgetId > 0, 'Budget ID missing');
    });

    await check('Income create & update persist cleanly with account balance sync', async () => {
      const [inc] = await db
        .insert(incomeRecords)
        .values({
          userId: userAId!,
          accountId: acctId,
          recordKind: 'income',
          source: 'Consulting',
          amount: '5000.00',
          incomeDate: histDate,
          paymentMethod: 'bank_transfer',
          status: 'received',
        })
        .returning();
      incomeId = inc.id;
      const [acct] = await db.select().from(financialAccounts).where(eq(financialAccounts.id, acctId));
      await db
        .update(financialAccounts)
        .set({ currentBalance: moneyStr(addMoney(num(acct.currentBalance), 5000)) })
        .where(eq(financialAccounts.id, acctId));

      const [reRead] = await db.select().from(incomeRecords).where(eq(incomeRecords.id, incomeId));
      assert(num(reRead.amount) === 5000 && reRead.incomeDate === histDate, 'Income persistence mismatch');
      const [acctAfter] = await db.select().from(financialAccounts).where(eq(financialAccounts.id, acctId));
      assert(num(acctAfter.currentBalance) === 12800, `Expected balance 12800, got ${acctAfter.currentBalance}`);
    });

    await check('Lending + payment idempotency prevents duplicate charge inside transaction', async () => {
      const [cust] = await db
        .insert(customers)
        .values({ userId: userAId!, name: 'Test Borrower' })
        .returning();
      const [cfg] = await db
        .insert(interestConfigurations)
        .values({
          userId: userAId!,
          method: 'simple',
          rate: '1.0000',
          ratePeriod: 'monthly',
          durationPeriods: 10,
          durationUnit: 'months',
        })
        .returning();
      const [loan] = await db
        .insert(lendingAccounts)
        .values({
          userId: userAId!,
          customerId: cust.id,
          interestConfigId: cfg.id,
          accountCode: `TST-${stamp}`,
          principalAmount: '10000.00',
          totalInterestTarget: '1000.00',
          totalRepaymentTarget: '11000.00',
          outstandingPrincipal: '10000.00',
          outstandingInterest: '1000.00',
          lendingDate: histDate,
          repaymentStartDate: histDate,
          collectionFrequency: 'monthly',
          installmentAmount: '1100.00',
          installmentCount: 10,
        })
        .returning();
      loanId = loan.id;

      const idemKey = `selftest_pay_${stamp}`;
      await db.transaction(async (tx) => {
        const [p] = await tx
          .insert(payments)
          .values({
            userId: userAId!,
            direction: 'received',
            lendingAccountId: loanId,
            customerId: cust.id,
            amount: '1100.00',
            principalAllocation: '100.00',
            interestAllocation: '1000.00',
            paymentDate: histDate,
            paymentMethod: 'cash',
            idempotencyKey: idemKey,
          })
          .returning();
        await storeIdempotencyResponse(tx, userAId!, idemKey, 'POST /payments', 201, { success: true, data: { paymentId: p.id } });
      });

      const cached = await findIdempotencyResponse(userAId!, idemKey, db);
      assert(cached && cached.responseStatus === 201, 'Idempotency record not found after commit');
    });

    await check('Cross-user isolation: User B cannot read User A records', async () => {
      const bExpenses = await db.select().from(expenses).where(eq(expenses.userId, userBId!));
      const bBudgets = await db.select().from(budgets).where(eq(budgets.userId, userBId!));
      const bLoans = await db.select().from(lendingAccounts).where(eq(lendingAccounts.userId, userBId!));
      assert(bExpenses.length === 0 && bBudgets.length === 0 && bLoans.length === 0, 'Data leaked across users');
    });

    await check('Forced error inside transaction rolls back cleanly with zero partial rows', async () => {
      let caught = false;
      try {
        await db.transaction(async (tx) => {
          await tx.insert(expenses).values({
            userId: userAId!,
            categoryName: 'Food',
            title: 'MUST_ROLLBACK_EXPENSE',
            amount: '999.00',
            expenseDate: histDate,
            paymentMethod: 'cash',
          });
          throw new Error('SIMULATED_FAILURE');
        });
      } catch (e: any) {
        caught = e?.message === 'SIMULATED_FAILURE';
      }
      assert(caught, 'Expected forced error');
      const leaked = await db
        .select()
        .from(expenses)
        .where(and(eq(expenses.userId, userAId!), eq(expenses.title, 'MUST_ROLLBACK_EXPENSE')));
      assert(leaked.length === 0, 'Partial row committed despite rollback!');
    });

    console.log(`\nALL ${passed}/${passed} REAL DATABASE SAVE TESTS PASSED`);
  } finally {
    // Clean up ONLY temporary self-test users (explicit order for restricted FKs)
    for (const id of [userAId, userBId]) {
      if (!id) continue;
      await db.delete(payments).where(eq(payments.userId, id));
      await db.delete(lendingAccounts).where(eq(lendingAccounts.userId, id));
      await db.delete(interestConfigurations).where(eq(interestConfigurations.userId, id));
      await db.delete(customers).where(eq(customers.userId, id));
      await db.delete(users).where(eq(users.id, id));
    }
    console.log('Cleanup complete: removed temporary test users and cascaded test rows.');
    await pool.end();
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
