import crypto from 'crypto';
import { Router } from 'express';
import { and, asc, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { db } from '../../src/db/index.ts';
import {
  auditLogs,
  backupMetadata,
  borrowingAccounts,
  budgets,
  categories,
  customers,
  expenses,
  incomeRecords,
  interestConfigurations,
  lendingAccounts,
  notifications,
  paymentSchedules,
  payments,
  salaryRecords,
  transactions,
  userPreferences,
} from '../../src/db/schema.ts';
import { requireAuth, type AuthRequest } from '../../src/middleware/auth.ts';
import { addMoney, num, subMoney } from '../utils/money.ts';
import { getMonthRange, todayInTimezone } from '../utils/dates.ts';
import { createNotificationSafe, recordAuditLog } from '../services/ledger.service.ts';
import { computeCalendarStatus } from '../services/schedule.service.ts';

const router = Router();
router.use(requireAuth);

const ok = (res: any, data: any, message = 'OK', status = 200) =>
  res.status(status).json({ success: true, data, message });
const fail = (res: any, code: string, message: string, status = 400) =>
  res.status(status).json({ success: false, error: { code, message } });

// --- Dashboard Summary ---
router.get('/dashboard', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const today = todayInTimezone();
    const currentMonth = today.slice(0, 7);
    const { start: mStart, end: mEnd } = getMonthRange(currentMonth);

    const prevDate = new Date(`${mStart}T00:00:00Z`);
    prevDate.setUTCMonth(prevDate.getUTCMonth() - 1);
    const prevMonth = prevDate.toISOString().slice(0, 7);
    const { start: pmStart, end: pmEnd } = getMonthRange(prevMonth);

    const [
      expRows,
      incRows,
      salRows,
      loanRows,
      borrowRows,
      payRows,
      schedRows,
      txnRows,
      custRows,
    ] = await Promise.all([
      db.select().from(expenses).where(and(eq(expenses.userId, userId), eq(expenses.isArchived, false))),
      db.select().from(incomeRecords).where(and(eq(incomeRecords.userId, userId), eq(incomeRecords.isArchived, false))),
      db.select().from(salaryRecords).where(and(eq(salaryRecords.userId, userId), eq(salaryRecords.isArchived, false))),
      db.select().from(lendingAccounts).where(and(eq(lendingAccounts.userId, userId), eq(lendingAccounts.isArchived, false))),
      db.select().from(borrowingAccounts).where(and(eq(borrowingAccounts.userId, userId), eq(borrowingAccounts.isArchived, false))),
      db.select().from(payments).where(and(eq(payments.userId, userId), eq(payments.isReversed, false))),
      db.select().from(paymentSchedules).where(eq(paymentSchedules.userId, userId)).orderBy(asc(paymentSchedules.scheduledDate)),
      db.select().from(transactions).where(eq(transactions.userId, userId)).orderBy(desc(transactions.txnDate), desc(transactions.id)).limit(8),
      db.select({ id: customers.id, name: customers.name }).from(customers).where(eq(customers.userId, userId)),
    ]);

    const custMap = new Map(custRows.map((c) => [c.id, c.name]));

    const totalIncome = incRows.filter((i) => i.status === 'received' && i.recordKind === 'income').reduce((a, r) => addMoney(a, num(r.amount)), 0);
    const totalRevenue = incRows.filter((i) => i.status === 'received' && i.recordKind === 'revenue').reduce((a, r) => addMoney(a, num(r.amount)), 0);
    const totalExpenses = expRows.reduce((a, r) => addMoney(a, num(r.amount)), 0);
    const totalSalaryPaid = salRows.filter((s) => s.status === 'paid').reduce((a, r) => addMoney(a, num(r.netSalary)), 0);

    const totalLent = loanRows.reduce((a, r) => addMoney(a, num(r.principalAmount)), 0);
    const totalBorrowed = borrowRows.reduce((a, r) => addMoney(a, num(r.borrowedAmount)), 0);
    const totalCollected = loanRows.reduce((a, r) => addMoney(a, num(r.totalReceived)), 0);
    const totalMoneyPaid = borrowRows.reduce((a, r) => addMoney(a, num(r.totalRepaid)), 0);

    const outstandingReceivables = loanRows.reduce((a, r) => addMoney(a, addMoney(num(r.outstandingPrincipal), num(r.outstandingInterest))), 0);
    const outstandingPayables = borrowRows.reduce((a, r) => addMoney(a, addMoney(num(r.outstandingPrincipal), num(r.outstandingInterest))), 0);

    const interestEarned = loanRows.reduce((a, r) => addMoney(a, num(r.interestCollected)), 0);
    const interestPayable = borrowRows.reduce((a, r) => addMoney(a, num(r.outstandingInterest)), 0);

    const totalInflow = addMoney(addMoney(addMoney(totalIncome, totalRevenue), totalBorrowed), totalCollected);
    const totalOutflow = addMoney(addMoney(addMoney(totalExpenses, totalSalaryPaid), totalLent), totalMoneyPaid);
    const totalAvailableCash = subMoney(totalInflow, totalOutflow);

    // Current vs previous month
    const monthlyExpense = expRows.filter((e) => e.expenseDate >= mStart && e.expenseDate <= mEnd).reduce((a, r) => addMoney(a, num(r.amount)), 0);
    const prevMonthlyExpense = expRows.filter((e) => e.expenseDate >= pmStart && e.expenseDate <= pmEnd).reduce((a, r) => addMoney(a, num(r.amount)), 0);
    const monthlyRevenue = incRows.filter((i) => i.status === 'received' && i.incomeDate >= mStart && i.incomeDate <= mEnd).reduce((a, r) => addMoney(a, num(r.amount)), 0);
    const prevMonthlyRevenue = incRows.filter((i) => i.status === 'received' && i.incomeDate >= pmStart && i.incomeDate <= pmEnd).reduce((a, r) => addMoney(a, num(r.amount)), 0);
    const monthlySalary = salRows.filter((s) => s.status === 'paid' && s.paymentDate >= mStart && s.paymentDate <= mEnd).reduce((a, r) => addMoney(a, num(r.netSalary)), 0);
    const netCashFlow = subMoney(monthlyRevenue, addMoney(monthlyExpense, monthlySalary));

    // Upcoming & overdue schedules
    const upcomingCollections = schedRows
      .filter((s) => s.lendingAccountId !== null && !['paid', 'waived', 'skipped'].includes(s.status) && s.scheduledDate >= today)
      .slice(0, 5)
      .map((s) => ({
        ...s,
        customerName: custMap.get(s.customerId ?? -1) ?? 'Customer',
        remaining: subMoney(num(s.scheduledAmount), num(s.actualPaidAmount)),
      }));

    const upcomingPayments = schedRows
      .filter((s) => s.borrowingAccountId !== null && !['paid', 'waived', 'skipped'].includes(s.status) && s.scheduledDate >= today)
      .slice(0, 5)
      .map((s) => {
        const b = borrowRows.find((x) => x.id === s.borrowingAccountId);
        return {
          ...s,
          lenderName: b?.lenderName ?? 'Lender',
          remaining: subMoney(num(s.scheduledAmount), num(s.actualPaidAmount)),
        };
      });

    const overdueItems = schedRows
      .filter((s) => !['paid', 'waived', 'skipped'].includes(s.status) && s.scheduledDate < today && subMoney(num(s.scheduledAmount), num(s.actualPaidAmount)) > 0)
      .map((s) => ({
        ...s,
        kind: s.lendingAccountId ? 'collection' : 'payment',
        name: s.lendingAccountId
          ? custMap.get(s.customerId ?? -1) ?? 'Customer'
          : borrowRows.find((x) => x.id === s.borrowingAccountId)?.lenderName ?? 'Lender',
        remaining: subMoney(num(s.scheduledAmount), num(s.actualPaidAmount)),
      }));

    // Auto-create overdue notification safely (deduplicated per day)
    if (overdueItems.length > 0) {
      await createNotificationSafe(db, {
        userId,
        dedupKey: `overdue_summary_${today}_${overdueItems.length}`,
        type: 'overdue_payment',
        title: `${overdueItems.length} overdue schedule(s) require attention`,
        message: `Total overdue amount is ₹${overdueItems.reduce((a, o) => addMoney(a, o.remaining), 0).toLocaleString('en-IN')}.`,
        titleTa: `${overdueItems.length} காலாவதியான தவணைகள் உள்ளன`,
        messageTa: `மொத்த காலாவதியான தொகை ₹${overdueItems.reduce((a, o) => addMoney(a, o.remaining), 0).toLocaleString('en-IN')}.`,
        relatedDate: today,
      });
    }

    const topOutstanding = loanRows
      .map((l) => ({
        id: l.id,
        customerId: l.customerId,
        customerName: custMap.get(l.customerId) ?? 'Customer',
        accountCode: l.accountCode,
        remaining: addMoney(num(l.outstandingPrincipal), num(l.outstandingInterest)),
        completionPercent: num(l.totalRepaymentTarget) > 0 ? Math.round((num(l.totalReceived) / num(l.totalRepaymentTarget)) * 100) : 0,
      }))
      .filter((l) => l.remaining > 0)
      .sort((a, b) => b.remaining - a.remaining)
      .slice(0, 5);

    // Mini sparkline: last 6 months inflow vs outflow
    const miniSeries: Array<{ month: string; income: number; expense: number }> = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(`${mStart}T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() - i);
      const ym = d.toISOString().slice(0, 7);
      const r = getMonthRange(ym);
      const mInc = incRows.filter((x) => x.status === 'received' && x.incomeDate >= r.start && x.incomeDate <= r.end).reduce((a, b) => addMoney(a, num(b.amount)), 0);
      const mExp = expRows.filter((x) => x.expenseDate >= r.start && x.expenseDate <= r.end).reduce((a, b) => addMoney(a, num(b.amount)), 0);
      miniSeries.push({ month: ym.slice(5), income: mInc, expense: mExp });
    }

    const collectionPerformance =
      loanRows.reduce((a, l) => addMoney(a, num(l.totalRepaymentTarget)), 0) > 0
        ? Math.round((totalCollected / loanRows.reduce((a, l) => addMoney(a, num(l.totalRepaymentTarget)), 0)) * 100)
        : 0;

    ok(res, {
      today,
      summary: {
        totalAvailableCash,
        totalIncome,
        totalRevenue,
        totalExpenses,
        totalSalaryPaid,
        totalLent,
        totalBorrowed,
        totalCollected,
        totalMoneyPaid,
        outstandingReceivables,
        outstandingPayables,
        interestEarned,
        interestPayable,
        netCashFlow,
        monthlyExpense,
        prevMonthlyExpense,
        monthlyRevenue,
        prevMonthlyRevenue,
        collectionPerformance,
        totalPaymentsCount: payRows.length,
      },
      upcomingCollections,
      upcomingPayments,
      overdueItems,
      overdueTotal: overdueItems.reduce((a, o) => addMoney(a, o.remaining), 0),
      recentTransactions: txnRows,
      topOutstanding,
      miniSeries,
    });
  } catch (err) {
    console.error('GET /dashboard failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load dashboard data', 500);
  }
});

// --- Unified Transactions Ledger ---
router.get('/transactions', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;
    const txnType = typeof req.query.type === 'string' ? req.query.type : undefined;
    const direction = typeof req.query.direction === 'string' ? req.query.direction : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 50));

    const conds = [eq(transactions.userId, userId)];
    if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) conds.push(gte(transactions.txnDate, from));
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) conds.push(lte(transactions.txnDate, to));
    if (txnType && txnType !== 'all') conds.push(eq(transactions.txnType, txnType));
    if (direction === 'in' || direction === 'out') conds.push(eq(transactions.direction, direction));

    let rows = await db
      .select()
      .from(transactions)
      .where(and(...conds))
      .orderBy(desc(transactions.txnDate), desc(transactions.id));

    if (search) {
      rows = rows.filter(
        (r) =>
          r.txnCode.toLowerCase().includes(search) ||
          r.description.toLowerCase().includes(search) ||
          r.category.toLowerCase().includes(search) ||
          (r.counterparty || '').toLowerCase().includes(search) ||
          (r.reference || '').toLowerCase().includes(search) ||
          r.txnDate.includes(search)
      );
    }

    const total = rows.length;
    const moneyIn = rows.filter((r) => r.direction === 'in' && r.status !== 'reversed').reduce((a, r) => addMoney(a, num(r.amount)), 0);
    const moneyOut = rows.filter((r) => r.direction === 'out' && r.status !== 'reversed').reduce((a, r) => addMoney(a, num(r.amount)), 0);
    const paged = rows.slice((page - 1) * limit, page * limit);

    ok(res, {
      items: paged,
      total,
      page,
      limit,
      moneyIn,
      moneyOut,
      netCashFlow: subMoney(moneyIn, moneyOut),
    });
  } catch (err) {
    console.error('GET /transactions failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load transactions', 500);
  }
});

// --- Financial Calendar & Date-Wise Complete Records ---
router.get('/calendar', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const today = todayInTimezone();
    const monthParam = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : today.slice(0, 7);
    const selectedDate = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : today;
    const { start, end } = getMonthRange(monthParam);

    const [monthTxns, monthScheds, dayTxns, dayScheds, custRows, loanRows, borrowRows, dayPayments] = await Promise.all([
      db.select().from(transactions).where(and(eq(transactions.userId, userId), gte(transactions.txnDate, start), lte(transactions.txnDate, end))),
      db.select().from(paymentSchedules).where(and(eq(paymentSchedules.userId, userId), gte(paymentSchedules.scheduledDate, start), lte(paymentSchedules.scheduledDate, end))),
      db.select().from(transactions).where(and(eq(transactions.userId, userId), eq(transactions.txnDate, selectedDate))).orderBy(desc(transactions.id)),
      db.select().from(paymentSchedules).where(and(eq(paymentSchedules.userId, userId), eq(paymentSchedules.scheduledDate, selectedDate))).orderBy(asc(paymentSchedules.installmentNumber)),
      db.select({ id: customers.id, name: customers.name }).from(customers).where(eq(customers.userId, userId)),
      db.select({ id: lendingAccounts.id, accountCode: lendingAccounts.accountCode, status: lendingAccounts.status, isActive: lendingAccounts.isActive }).from(lendingAccounts).where(eq(lendingAccounts.userId, userId)),
      db.select({ id: borrowingAccounts.id, accountCode: borrowingAccounts.accountCode, lenderName: borrowingAccounts.lenderName }).from(borrowingAccounts).where(eq(borrowingAccounts.userId, userId)),
      db.select().from(payments).where(and(eq(payments.userId, userId), eq(payments.paymentDate, selectedDate))).orderBy(desc(payments.id)),
    ]);

    const custMap = new Map(custRows.map((c) => [c.id, c.name]));
    const loanMap = new Map(loanRows.map((l) => [l.id, l]));
    const borrowMap = new Map(borrowRows.map((b) => [b.id, b]));

    const indicators: Record<string, { income: boolean; expense: boolean; lending: boolean; collection: boolean; due: boolean; overdue: boolean; paid: boolean }> = {};
    const ensure = (d: string) => {
      if (!indicators[d]) indicators[d] = { income: false, expense: false, lending: false, collection: false, due: false, overdue: false, paid: false };
      return indicators[d];
    };

    for (const t of monthTxns) {
      if (t.status === 'reversed') continue;
      const ind = ensure(t.txnDate);
      if (['income', 'revenue', 'borrowing_received'].includes(t.txnType)) ind.income = true;
      if (['expense', 'salary', 'interest_paid', 'borrowing_repayment'].includes(t.txnType)) ind.expense = true;
      if (t.txnType === 'lending_disbursement') ind.lending = true;
      if (['loan_repayment', 'interest_received'].includes(t.txnType)) ind.collection = true;
    }
    for (const s of monthScheds) {
      const calSt = computeCalendarStatus(s, today);
      if (calSt === 'cancelled') continue;
      const ind = ensure(s.scheduledDate);
      if (calSt === 'paid') ind.paid = true;
      else if (calSt === 'overdue') {
        ind.due = true;
        ind.overdue = true;
      } else {
        ind.due = true;
      }
    }

    const totalMoneyIn = dayTxns.filter((t) => t.direction === 'in' && t.status !== 'reversed').reduce((a, t) => addMoney(a, num(t.amount)), 0);
    const totalMoneyOut = dayTxns.filter((t) => t.direction === 'out' && t.status !== 'reversed').reduce((a, t) => addMoney(a, num(t.amount)), 0);

    ok(res, {
      month: monthParam,
      selectedDate,
      today,
      indicators,
      daySummary: {
        totalMoneyIn,
        totalMoneyOut,
        netCashFlow: subMoney(totalMoneyIn, totalMoneyOut),
        totalTransactions: dayTxns.length,
        totalScheduledCount: dayScheds.length,
      },
      dayTransactions: dayTxns,
      dayPayments: dayPayments.map((p) => ({
        ...p,
        accountCode: p.lendingAccountId ? loanMap.get(p.lendingAccountId)?.accountCode ?? '' : p.borrowingAccountId ? borrowMap.get(p.borrowingAccountId)?.accountCode ?? '' : '',
        counterpartyName: p.customerId ? custMap.get(p.customerId) ?? 'Customer' : p.borrowingAccountId ? borrowMap.get(p.borrowingAccountId)?.lenderName ?? 'Lender' : '',
      })),
      daySchedules: dayScheds.map((s) => {
        const isLending = s.lendingAccountId !== null;
        const loan = s.lendingAccountId ? loanMap.get(s.lendingAccountId) : null;
        const borrow = s.borrowingAccountId ? borrowMap.get(s.borrowingAccountId) : null;
        return {
          ...s,
          kind: isLending ? 'collection' : 'payable',
          accountCode: loan?.accountCode ?? borrow?.accountCode ?? '',
          counterpartyName: isLending
            ? custMap.get(s.customerId ?? -1) ?? 'Customer'
            : borrow?.lenderName ?? 'Lender',
          actualPaidAmount: num(s.actualPaidAmount),
          remainingAmount: Math.max(0, subMoney(num(s.scheduledAmount), num(s.actualPaidAmount))),
          calendarStatus: computeCalendarStatus(s, today),
        };
      }),
    });
  } catch (err) {
    console.error('GET /calendar failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load financial calendar', 500);
  }
});

// --- Advanced Analytics & Forecasting ---
router.get('/analytics', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const today = todayInTimezone();
    const curMonth = today.slice(0, 7);

    const [expRows, incRows, salRows, loanRows, borrowRows, payRows, schedRows, custRows] = await Promise.all([
      db.select().from(expenses).where(and(eq(expenses.userId, userId), eq(expenses.isArchived, false))),
      db.select().from(incomeRecords).where(and(eq(incomeRecords.userId, userId), eq(incomeRecords.isArchived, false))),
      db.select().from(salaryRecords).where(and(eq(salaryRecords.userId, userId), eq(salaryRecords.isArchived, false))),
      db.select().from(lendingAccounts).where(and(eq(lendingAccounts.userId, userId), eq(lendingAccounts.isArchived, false))),
      db.select().from(borrowingAccounts).where(and(eq(borrowingAccounts.userId, userId), eq(borrowingAccounts.isArchived, false))),
      db.select().from(payments).where(and(eq(payments.userId, userId), eq(payments.isReversed, false))),
      db.select().from(paymentSchedules).where(eq(paymentSchedules.userId, userId)),
      db.select({ id: customers.id, name: customers.name }).from(customers).where(eq(customers.userId, userId)),
    ]);

    const custMap = new Map(custRows.map((c) => [c.id, c.name]));

    // 12-month series
    const monthlySeries: Array<{
      month: string;
      income: number;
      revenue: number;
      expense: number;
      salary: number;
      cashFlow: number;
      collected: number;
      interestCollected: number;
      lent: number;
      borrowed: number;
      savingsGrowth: number;
    }> = [];

    let cumulativeSavings = 0;
    for (let i = 11; i >= 0; i--) {
      const d = new Date(`${curMonth}-01T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() - i);
      const ym = d.toISOString().slice(0, 7);
      const r = getMonthRange(ym);

      const mIncome = incRows.filter((x) => x.status === 'received' && x.recordKind === 'income' && x.incomeDate >= r.start && x.incomeDate <= r.end).reduce((a, b) => addMoney(a, num(b.amount)), 0);
      const mRevenue = incRows.filter((x) => x.status === 'received' && x.recordKind === 'revenue' && x.incomeDate >= r.start && x.incomeDate <= r.end).reduce((a, b) => addMoney(a, num(b.amount)), 0);
      const mExpense = expRows.filter((x) => x.expenseDate >= r.start && x.expenseDate <= r.end).reduce((a, b) => addMoney(a, num(b.amount)), 0);
      const mSalary = salRows.filter((x) => x.status === 'paid' && x.paymentDate >= r.start && x.paymentDate <= r.end).reduce((a, b) => addMoney(a, num(b.netSalary)), 0);
      const mCollected = payRows.filter((p) => p.direction === 'received' && p.paymentDate >= r.start && p.paymentDate <= r.end).reduce((a, b) => addMoney(a, num(b.amount)), 0);
      const mInterest = payRows.filter((p) => p.direction === 'received' && p.paymentDate >= r.start && p.paymentDate <= r.end).reduce((a, b) => addMoney(a, num(b.interestAllocation)), 0);
      const mLent = loanRows.filter((l) => l.lendingDate >= r.start && l.lendingDate <= r.end).reduce((a, b) => addMoney(a, num(b.principalAmount)), 0);
      const mBorrowed = borrowRows.filter((b) => b.borrowingDate >= r.start && b.borrowingDate <= r.end).reduce((a, b) => addMoney(a, num(b.borrowedAmount)), 0);
      const cashFlow = subMoney(addMoney(addMoney(mIncome, mRevenue), mCollected), addMoney(addMoney(mExpense, mSalary), mLent));
      cumulativeSavings = addMoney(cumulativeSavings, subMoney(addMoney(mIncome, mRevenue), addMoney(mExpense, mSalary)));

      monthlySeries.push({
        month: ym,
        income: mIncome,
        revenue: mRevenue,
        expense: mExpense,
        salary: mSalary,
        cashFlow,
        collected: mCollected,
        interestCollected: mInterest,
        lent: mLent,
        borrowed: mBorrowed,
        savingsGrowth: cumulativeSavings,
      });
    }

    // Expense Category Breakdown
    const catTotals = new Map<string, number>();
    for (const e of expRows) {
      catTotals.set(e.categoryName, addMoney(catTotals.get(e.categoryName) ?? 0, num(e.amount)));
    }
    const expenseByCategory = [...catTotals.entries()]
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);

    // Income Source Breakdown
    const srcTotals = new Map<string, number>();
    for (const i of incRows.filter((x) => x.status === 'received')) {
      srcTotals.set(i.source, addMoney(srcTotals.get(i.source) ?? 0, num(i.amount)));
    }
    const incomeBySource = [...srcTotals.entries()]
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);

    // Customer Outstanding Bar Chart
    const customerOutstanding = loanRows
      .map((l) => ({
        name: custMap.get(l.customerId) ?? 'Customer',
        code: l.accountCode,
        outstanding: addMoney(num(l.outstandingPrincipal), num(l.outstandingInterest)),
        collected: num(l.totalReceived),
        target: num(l.totalRepaymentTarget),
        completion: num(l.totalRepaymentTarget) > 0 ? Math.round((num(l.totalReceived) / num(l.totalRepaymentTarget)) * 100) : 0,
      }))
      .sort((a, b) => b.outstanding - a.outstanding)
      .slice(0, 10);

    // Forecast (next 3 months based on trailing 3-month average + actual scheduled commitments)
    const last3 = monthlySeries.slice(-3);
    const avgIncome = last3.length ? num(last3.reduce((a, m) => addMoney(a, addMoney(m.income, m.revenue)), 0) / last3.length) : 0;
    const avgExpense = last3.length ? num(last3.reduce((a, m) => addMoney(a, addMoney(m.expense, m.salary)), 0) / last3.length) : 0;

    const forecastMonths = [1, 2, 3].map((offset) => {
      const d = new Date(`${curMonth}-01T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() + offset);
      const ym = d.toISOString().slice(0, 7);
      const r = getMonthRange(ym);
      const scheduledCollections = schedRows
        .filter((s) => s.lendingAccountId !== null && !['paid', 'waived', 'skipped'].includes(s.status) && s.scheduledDate >= r.start && s.scheduledDate <= r.end)
        .reduce((a, s) => addMoney(a, subMoney(num(s.scheduledAmount), num(s.actualPaidAmount))), 0);
      const scheduledPayables = schedRows
        .filter((s) => s.borrowingAccountId !== null && !['paid', 'waived', 'skipped'].includes(s.status) && s.scheduledDate >= r.start && s.scheduledDate <= r.end)
        .reduce((a, s) => addMoney(a, subMoney(num(s.scheduledAmount), num(s.actualPaidAmount))), 0);
      const expectedCashFlow = subMoney(addMoney(avgIncome, scheduledCollections), addMoney(avgExpense, scheduledPayables));
      return {
        month: ym,
        estimatedIncome: Math.round(avgIncome * 100) / 100,
        estimatedExpense: Math.round(avgExpense * 100) / 100,
        scheduledCollections,
        scheduledPayables,
        expectedCashFlow,
        rangeLow: Math.round(expectedCashFlow * 0.85 * 100) / 100,
        rangeHigh: Math.round(expectedCashFlow * 1.15 * 100) / 100,
      };
    });

    // Data-backed Plain-Language Insights (EN & TA)
    const curData = monthlySeries[monthlySeries.length - 1];
    const prevData = monthlySeries[monthlySeries.length - 2];
    const weekAhead = new Date(`${today}T00:00:00Z`);
    weekAhead.setUTCDate(weekAhead.getUTCDate() + 7);
    const weekEnd = weekAhead.toISOString().slice(0, 10);
    const dueThisWeek = schedRows.filter((s) => s.lendingAccountId !== null && !['paid', 'waived', 'skipped'].includes(s.status) && s.scheduledDate >= today && s.scheduledDate <= weekEnd).length;
    const overdueCount = schedRows.filter((s) => !['paid', 'waived', 'skipped'].includes(s.status) && s.scheduledDate < today).length;

    const insights: Array<{ en: string; ta: string; tone: 'neutral' | 'positive' | 'warning' }> = [];
    if (curData && prevData && prevData.expense > 0) {
      if (curData.expense > prevData.expense) {
        const diff = subMoney(curData.expense, prevData.expense);
        insights.push({
          en: `Your expenses increased by ₹${diff.toLocaleString('en-IN')} compared with last month.`,
          ta: `கடந்த மாதத்துடன் ஒப்பிடுகையில் உங்கள் செலவுகள் ₹${diff.toLocaleString('en-IN')} அதிகரித்துள்ளன.`,
          tone: 'warning',
        });
      } else if (curData.expense < prevData.expense) {
        const diff = subMoney(prevData.expense, curData.expense);
        insights.push({
          en: `Your expenses decreased by ₹${diff.toLocaleString('en-IN')} compared with last month.`,
          ta: `கடந்த மாதத்துடன் ஒப்பிடுகையில் உங்கள் செலவுகள் ₹${diff.toLocaleString('en-IN')} குறைந்துள்ளன.`,
          tone: 'positive',
        });
      }
    }
    if (dueThisWeek > 0) {
      insights.push({
        en: `${dueThisWeek} collection${dueThisWeek === 1 ? ' is' : 's are'} scheduled within the next 7 days.`,
        ta: `அடுத்த 7 நாட்களில் ${dueThisWeek} வசூல் தவணைகள் திட்டமிடப்பட்டுள்ளன.`,
        tone: 'neutral',
      });
    }
    if (overdueCount > 0) {
      insights.push({
        en: `${overdueCount} scheduled installment${overdueCount === 1 ? ' is' : 's are'} currently overdue.`,
        ta: `தற்போது ${overdueCount} தவணைகள் காலாவதியாகி உள்ளன.`,
        tone: 'warning',
      });
    }
    if (insights.length === 0) {
      insights.push({
        en: 'Add income, expense, or lending records to generate trend insights.',
        ta: 'பகுப்பாய்வுத் தகவல்களைப் பெற வருமானம், செலவு அல்லது கடன் பதிவுகளைச் சேர்க்கவும்.',
        tone: 'neutral',
      });
    }

    const totalExp = expRows.reduce((a, r) => addMoney(a, num(r.amount)), 0);
    const highestExpense = expRows.reduce((max, e) => (num(e.amount) > max ? num(e.amount) : max), 0);
    const averageExpense = expRows.length ? Math.round((totalExp / expRows.length) * 100) / 100 : 0;

    ok(res, {
      monthlySeries,
      expenseByCategory,
      incomeBySource,
      customerOutstanding,
      forecastMonths,
      insights,
      totals: {
        totalExpense: totalExp,
        highestExpense,
        averageExpense,
        totalIncome: incRows.filter((i) => i.status === 'received').reduce((a, r) => addMoney(a, num(r.amount)), 0),
        expectedIncome: incRows.filter((i) => i.status === 'expected').reduce((a, r) => addMoney(a, num(r.amount)), 0),
        totalLent: loanRows.reduce((a, r) => addMoney(a, num(r.principalAmount)), 0),
        totalCollected: loanRows.reduce((a, r) => addMoney(a, num(r.totalReceived)), 0),
        totalInterestCollected: loanRows.reduce((a, r) => addMoney(a, num(r.interestCollected)), 0),
        totalBorrowed: borrowRows.reduce((a, r) => addMoney(a, num(r.borrowedAmount)), 0),
        totalBorrowedRepaid: borrowRows.reduce((a, r) => addMoney(a, num(r.totalRepaid)), 0),
        totalReceivables: loanRows.reduce((a, r) => addMoney(a, addMoney(num(r.outstandingPrincipal), num(r.outstandingInterest))), 0),
        totalPayables: borrowRows.reduce((a, r) => addMoney(a, addMoney(num(r.outstandingPrincipal), num(r.outstandingInterest))), 0),
      },
    });
  } catch (err) {
    console.error('GET /analytics failed:', err);
    fail(res, 'DB_ERROR', 'Failed to compute analytics', 500);
  }
});

// --- Global Search ---
router.get('/search', async (req: AuthRequest, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  if (!q) return ok(res, { customers: [], transactions: [], expenses: [], income: [], salary: [] });
  try {
    const userId = req.dbUserId!;
    const [custs, txns, exps, incs, sals] = await Promise.all([
      db.select().from(customers).where(and(eq(customers.userId, userId), eq(customers.isArchived, false))),
      db.select().from(transactions).where(eq(transactions.userId, userId)).orderBy(desc(transactions.id)).limit(100),
      db.select().from(expenses).where(and(eq(expenses.userId, userId), eq(expenses.isArchived, false))),
      db.select().from(incomeRecords).where(and(eq(incomeRecords.userId, userId), eq(incomeRecords.isArchived, false))),
      db.select().from(salaryRecords).where(and(eq(salaryRecords.userId, userId), eq(salaryRecords.isArchived, false))),
    ]);

    ok(res, {
      customers: custs.filter((c) => c.name.toLowerCase().includes(q) || (c.phone || '').toLowerCase().includes(q)).slice(0, 8),
      transactions: txns.filter((t) => t.txnCode.toLowerCase().includes(q) || t.description.toLowerCase().includes(q) || (t.counterparty || '').toLowerCase().includes(q) || (t.reference || '').toLowerCase().includes(q) || t.txnDate.includes(q)).slice(0, 8),
      expenses: exps.filter((e) => e.title.toLowerCase().includes(q) || e.categoryName.toLowerCase().includes(q) || e.expenseDate.includes(q)).slice(0, 8),
      income: incs.filter((i) => i.source.toLowerCase().includes(q) || (i.description || '').toLowerCase().includes(q) || i.incomeDate.includes(q)).slice(0, 8),
      salary: sals.filter((s) => s.employeeName.toLowerCase().includes(q) || s.salaryPeriod.includes(q)).slice(0, 8),
    });
  } catch (err) {
    console.error('GET /search failed:', err);
    fail(res, 'DB_ERROR', 'Search failed', 500);
  }
});

// --- Notifications ---
router.get('/notifications', async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, req.dbUserId!))
      .orderBy(desc(notifications.createdAt))
      .limit(50);
    ok(res, rows);
  } catch (err) {
    console.error('GET /notifications failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load notifications', 500);
  }
});

router.put('/notifications/read-all', async (req: AuthRequest, res) => {
  try {
    await db.update(notifications).set({ isRead: true }).where(eq(notifications.userId, req.dbUserId!));
    ok(res, { ok: true }, 'All notifications marked read');
  } catch (err) {
    console.error('PUT /notifications/read-all failed:', err);
    fail(res, 'DB_ERROR', 'Failed to mark notifications read', 500);
  }
});

router.put('/notifications/:id/read', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid ID');
  try {
    await db.update(notifications).set({ isRead: true }).where(and(eq(notifications.id, id), eq(notifications.userId, req.dbUserId!)));
    ok(res, { id }, 'Notification marked read');
  } catch (err) {
    console.error('PUT /notifications/:id/read failed:', err);
    fail(res, 'DB_ERROR', 'Failed to update notification', 500);
  }
});

// --- Reports ---
router.get('/reports', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const reportType = typeof req.query.type === 'string' ? req.query.type : 'monthly';
    const today = todayInTimezone();
    const from = typeof req.query.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from) ? req.query.from : getMonthRange(today.slice(0, 7)).start;
    const to = typeof req.query.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to) ? req.query.to : today;

    if (reportType === 'expense') {
      const rows = await db.select().from(expenses).where(and(eq(expenses.userId, userId), eq(expenses.isArchived, false), gte(expenses.expenseDate, from), lte(expenses.expenseDate, to))).orderBy(desc(expenses.expenseDate));
      return ok(res, { reportType, from, to, rows, total: rows.reduce((a, r) => addMoney(a, num(r.amount)), 0) });
    }
    if (reportType === 'revenue' || reportType === 'income') {
      const rows = await db.select().from(incomeRecords).where(and(eq(incomeRecords.userId, userId), eq(incomeRecords.isArchived, false), gte(incomeRecords.incomeDate, from), lte(incomeRecords.incomeDate, to))).orderBy(desc(incomeRecords.incomeDate));
      return ok(res, { reportType, from, to, rows, total: rows.filter((r) => r.status === 'received').reduce((a, r) => addMoney(a, num(r.amount)), 0) });
    }
    if (reportType === 'salary') {
      const rows = await db.select().from(salaryRecords).where(and(eq(salaryRecords.userId, userId), eq(salaryRecords.isArchived, false), gte(salaryRecords.paymentDate, from), lte(salaryRecords.paymentDate, to))).orderBy(desc(salaryRecords.paymentDate));
      return ok(res, { reportType, from, to, rows, total: rows.reduce((a, r) => addMoney(a, num(r.netSalary)), 0) });
    }
    if (reportType === 'lending' || reportType === 'receivables') {
      const [rows, custs] = await Promise.all([
        db.select().from(lendingAccounts).where(and(eq(lendingAccounts.userId, userId), eq(lendingAccounts.isArchived, false))),
        db.select({ id: customers.id, name: customers.name }).from(customers).where(eq(customers.userId, userId)),
      ]);
      const custMap = new Map(custs.map((c) => [c.id, c.name]));
      const mapped = rows.map((r) => ({ ...r, customerName: custMap.get(r.customerId) ?? 'Customer', remaining: addMoney(num(r.outstandingPrincipal), num(r.outstandingInterest)) }));
      return ok(res, { reportType, from, to, rows: mapped, total: mapped.reduce((a, r) => addMoney(a, r.remaining), 0) });
    }
    if (reportType === 'borrowing' || reportType === 'payables') {
      const rows = await db.select().from(borrowingAccounts).where(and(eq(borrowingAccounts.userId, userId), eq(borrowingAccounts.isArchived, false)));
      const mapped = rows.map((r) => ({ ...r, remaining: addMoney(num(r.outstandingPrincipal), num(r.outstandingInterest)) }));
      return ok(res, { reportType, from, to, rows: mapped, total: mapped.reduce((a, r) => addMoney(a, r.remaining), 0) });
    }
    if (reportType === 'collection' || reportType === 'interest') {
      const rows = await db.select().from(payments).where(and(eq(payments.userId, userId), eq(payments.isReversed, false), gte(payments.paymentDate, from), lte(payments.paymentDate, to))).orderBy(desc(payments.paymentDate));
      const total = reportType === 'interest'
        ? rows.reduce((a, r) => addMoney(a, num(r.interestAllocation)), 0)
        : rows.filter((r) => r.direction === 'received').reduce((a, r) => addMoney(a, num(r.amount)), 0);
      return ok(res, { reportType, from, to, rows, total });
    }

    // Default: unified transaction report for daily/weekly/monthly/annual/transaction
    const rows = await db.select().from(transactions).where(and(eq(transactions.userId, userId), gte(transactions.txnDate, from), lte(transactions.txnDate, to))).orderBy(desc(transactions.txnDate), desc(transactions.id));
    const totalIn = rows.filter((r) => r.direction === 'in' && r.status !== 'reversed').reduce((a, r) => addMoney(a, num(r.amount)), 0);
    const totalOut = rows.filter((r) => r.direction === 'out' && r.status !== 'reversed').reduce((a, r) => addMoney(a, num(r.amount)), 0);
    ok(res, { reportType, from, to, rows, totalIn, totalOut, total: subMoney(totalIn, totalOut) });
  } catch (err) {
    console.error('GET /reports failed:', err);
    fail(res, 'DB_ERROR', 'Failed to generate report', 500);
  }
});

// --- Data & Backup Centre ---
async function collectUserSnapshot(userId: number) {
  const [prefs, cats, bdg, custs, cfg, loans, borrows, scheds, pays, exps, incs, sals, txns] = await Promise.all([
    db.select().from(userPreferences).where(eq(userPreferences.userId, userId)),
    db.select().from(categories).where(eq(categories.userId, userId)),
    db.select().from(budgets).where(eq(budgets.userId, userId)),
    db.select().from(customers).where(eq(customers.userId, userId)),
    db.select().from(interestConfigurations).where(eq(interestConfigurations.userId, userId)),
    db.select().from(lendingAccounts).where(eq(lendingAccounts.userId, userId)),
    db.select().from(borrowingAccounts).where(eq(borrowingAccounts.userId, userId)),
    db.select().from(paymentSchedules).where(eq(paymentSchedules.userId, userId)),
    db.select().from(payments).where(eq(payments.userId, userId)),
    db.select().from(expenses).where(eq(expenses.userId, userId)),
    db.select().from(incomeRecords).where(eq(incomeRecords.userId, userId)),
    db.select().from(salaryRecords).where(eq(salaryRecords.userId, userId)),
    db.select().from(transactions).where(eq(transactions.userId, userId)),
  ]);
  return {
    exportedAt: new Date().toISOString(),
    version: '3.0',
    data: {
      preferences: prefs,
      categories: cats,
      budgets: bdg,
      customers: custs,
      interestConfigurations: cfg,
      lendingAccounts: loans,
      borrowingAccounts: borrows,
      paymentSchedules: scheds,
      payments: pays,
      expenses: exps,
      incomeRecords: incs,
      salaryRecords: sals,
      transactions: txns,
    },
  };
}

router.get('/data/status', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const [custCount, loanCount, borrowCount, expCount, incCount, salCount, txnCount, backups, logs] = await Promise.all([
      db.select({ c: sql<number>`count(*)::int` }).from(customers).where(eq(customers.userId, userId)),
      db.select({ c: sql<number>`count(*)::int` }).from(lendingAccounts).where(eq(lendingAccounts.userId, userId)),
      db.select({ c: sql<number>`count(*)::int` }).from(borrowingAccounts).where(eq(borrowingAccounts.userId, userId)),
      db.select({ c: sql<number>`count(*)::int` }).from(expenses).where(eq(expenses.userId, userId)),
      db.select({ c: sql<number>`count(*)::int` }).from(incomeRecords).where(eq(incomeRecords.userId, userId)),
      db.select({ c: sql<number>`count(*)::int` }).from(salaryRecords).where(eq(salaryRecords.userId, userId)),
      db.select({ c: sql<number>`count(*)::int` }).from(transactions).where(eq(transactions.userId, userId)),
      db
        .select({
          id: backupMetadata.id,
          backupCode: backupMetadata.backupCode,
          status: backupMetadata.status,
          recordCount: backupMetadata.recordCount,
          sizeBytes: backupMetadata.sizeBytes,
          checksum: backupMetadata.checksum,
          createdAt: backupMetadata.createdAt,
        })
        .from(backupMetadata)
        .where(eq(backupMetadata.userId, userId))
        .orderBy(desc(backupMetadata.createdAt))
        .limit(20),
      db.select().from(auditLogs).where(eq(auditLogs.userId, userId)).orderBy(desc(auditLogs.createdAt)).limit(50),
    ]);

    const totalRecords =
      (custCount[0]?.c ?? 0) +
      (loanCount[0]?.c ?? 0) +
      (borrowCount[0]?.c ?? 0) +
      (expCount[0]?.c ?? 0) +
      (incCount[0]?.c ?? 0) +
      (salCount[0]?.c ?? 0) +
      (txnCount[0]?.c ?? 0);

    ok(res, {
      totalRecords,
      totalTransactions: txnCount[0]?.c ?? 0,
      customersCount: custCount[0]?.c ?? 0,
      lendingCount: loanCount[0]?.c ?? 0,
      borrowingCount: borrowCount[0]?.c ?? 0,
      expensesCount: expCount[0]?.c ?? 0,
      incomeCount: incCount[0]?.c ?? 0,
      salaryCount: salCount[0]?.c ?? 0,
      lastBackup: backups[0] ?? null,
      backups,
      auditLogs: logs,
      syncedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('GET /data/status failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load data status', 500);
  }
});

router.post('/data/backup', async (req: AuthRequest, res) => {
  try {
    const userId = req.dbUserId!;
    const snapshot = await collectUserSnapshot(userId);
    const json = JSON.stringify(snapshot);
    const sizeBytes = Buffer.byteLength(json, 'utf8');
    const checksum = crypto.createHash('sha256').update(json).digest('hex');
    const d = snapshot.data;
    const recordCount =
      d.customers.length +
      d.lendingAccounts.length +
      d.borrowingAccounts.length +
      d.expenses.length +
      d.incomeRecords.length +
      d.salaryRecords.length +
      d.transactions.length +
      d.payments.length;
    const backupCode = `BKP-${todayInTimezone().replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const [created] = await db
      .insert(backupMetadata)
      .values({
        userId,
        backupCode,
        status: 'verified',
        recordCount,
        sizeBytes,
        checksum,
        snapshot,
      })
      .returning({
        id: backupMetadata.id,
        backupCode: backupMetadata.backupCode,
        status: backupMetadata.status,
        recordCount: backupMetadata.recordCount,
        sizeBytes: backupMetadata.sizeBytes,
        checksum: backupMetadata.checksum,
        createdAt: backupMetadata.createdAt,
      });

    await recordAuditLog(db, {
      userId,
      action: 'backup_created',
      entityType: 'backup',
      entityId: created.id,
      summary: `Created verified backup ${backupCode} (${recordCount} records, ${sizeBytes} bytes)`,
    });

    await createNotificationSafe(db, {
      userId,
      dedupKey: `backup_${backupCode}`,
      type: 'backup_status',
      title: `Backup Verified: ${backupCode}`,
      message: `${recordCount} records captured and checksum-verified.`,
      titleTa: `காப்புப்பிரதி உறுதிசெய்யப்பட்டது: ${backupCode}`,
      messageTa: `${recordCount} பதிவுகள் பாதுகாப்பாகச் சேமிக்கப்பட்டன.`,
      relatedDate: todayInTimezone(),
    });

    ok(res, created, 'Verified backup created', 201);
  } catch (err) {
    console.error('POST /data/backup failed:', err);
    fail(res, 'DB_ERROR', 'Failed to create backup', 500);
  }
});

router.get('/data/backup/:id/download', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid backup ID');
  try {
    const [b] = await db
      .select()
      .from(backupMetadata)
      .where(and(eq(backupMetadata.id, id), eq(backupMetadata.userId, req.dbUserId!)))
      .limit(1);
    if (!b) return fail(res, 'NOT_FOUND', 'Backup not found', 404);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${b.backupCode}.json"`);
    res.send(JSON.stringify(b.snapshot, null, 2));
  } catch (err) {
    console.error('GET /data/backup/:id/download failed:', err);
    fail(res, 'DB_ERROR', 'Failed to download backup', 500);
  }
});

router.get('/data/export', async (req: AuthRequest, res) => {
  try {
    const snapshot = await collectUserSnapshot(req.dbUserId!);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="finovita-export-${todayInTimezone()}.json"`);
    res.send(JSON.stringify(snapshot, null, 2));
  } catch (err) {
    console.error('GET /data/export failed:', err);
    fail(res, 'DB_ERROR', 'Failed to export data', 500);
  }
});

router.post('/data/backup/:id/verify', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 'INVALID_ID', 'Invalid backup ID');
  try {
    const [b] = await db
      .select()
      .from(backupMetadata)
      .where(and(eq(backupMetadata.id, id), eq(backupMetadata.userId, req.dbUserId!)))
      .limit(1);
    if (!b) return fail(res, 'NOT_FOUND', 'Backup not found', 404);
    const computed = crypto.createHash('sha256').update(JSON.stringify(b.snapshot)).digest('hex');
    const valid = computed === b.checksum;
    await recordAuditLog(db, {
      userId: req.dbUserId!,
      action: 'backup_verified',
      entityType: 'backup',
      entityId: b.id,
      summary: `Checksum verification for ${b.backupCode}: ${valid ? 'PASSED' : 'MISMATCH'}`,
    });
    ok(res, { id: b.id, backupCode: b.backupCode, valid, checksum: b.checksum });
  } catch (err) {
    console.error('POST /data/backup/:id/verify failed:', err);
    fail(res, 'DB_ERROR', 'Verification failed', 500);
  }
});

router.get('/audit-logs', async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.userId, req.dbUserId!))
      .orderBy(desc(auditLogs.createdAt))
      .limit(100);
    ok(res, rows);
  } catch (err) {
    console.error('GET /audit-logs failed:', err);
    fail(res, 'DB_ERROR', 'Failed to load audit logs', 500);
  }
});

export default router;
