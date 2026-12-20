import { addPeriod } from '../utils/dates.ts';
import { fromPaise, roundMoney, toPaise } from '../utils/money.ts';

export type InterestMethod =
  | 'none'
  | 'fixed_total_return'
  | 'fixed'
  | 'percentage'
  | 'simple'
  | 'compound'
  | 'flat'
  | 'reducing_balance';

export type RatePeriod = 'daily' | 'weekly' | 'monthly' | 'annual' | 'total';
export type DurationUnit = 'days' | 'weeks' | 'months' | 'years';
export type CollectionFrequency = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'annual' | 'custom';

export interface InterestInput {
  principal: number;
  hasInterest?: boolean;
  method: InterestMethod;
  rate: number; // Percentage, e.g. 2 means 2%
  ratePeriod: RatePeriod;
  compoundingFrequency?: 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'annual';
  calculationBasis?: '30_360' | 'actual_365' | 'exact_periods';
  fixedInterestAmount?: number;
  totalExpectedRepayment?: number;
  durationPeriods: number;
  durationUnit: DurationUnit;
  collectionFrequency: CollectionFrequency;
  installmentCount?: number;
  startDate?: string;
  customIntervalDays?: number | null;
}

export interface InterestBreakdownItem {
  installmentNumber: number;
  scheduledDate?: string;
  scheduledPrincipal: number;
  scheduledInterest: number;
  scheduledAmount: number;
  remainingPrincipalAfter: number;
}

export interface InterestResult {
  principal: number;
  actualGiven: number;
  hasInterest: boolean;
  method: InterestMethod;
  rate: number;
  ratePeriod: RatePeriod;
  annualEquivalentRate: number;
  dailyInterest: number;
  weeklyInterest: number;
  monthlyInterest: number;
  annualInterest: number;
  totalInterest: number;
  fixedProfit: number;
  totalRepayment: number;
  installmentCount: number;
  installmentAmount: number;
  finalInstallmentAmount: number;
  finalInstallmentAdjusted: boolean;
  firstDueDate: string | null;
  finalDueDate: string | null;
  expectedCompletionDate: string | null;
  formulaDescription: string;
  scheduleBreakdown: InterestBreakdownItem[];
}

function durationInYears(periods: number, unit: DurationUnit, basis: string): number {
  const daysPerYear = basis === '30_360' ? 360 : 365;
  if (unit === 'days') return periods / daysPerYear;
  if (unit === 'weeks') return (periods * 7) / 365;
  if (unit === 'months') return periods / 12;
  return periods;
}

function ratePeriodToAnnualMultiplier(ratePeriod: RatePeriod, basis: string): number {
  if (ratePeriod === 'daily') return basis === '30_360' ? 360 : 365;
  if (ratePeriod === 'weekly') return 52;
  if (ratePeriod === 'monthly') return 12;
  return 1;
}

function periodsInUnit(
  durationPeriods: number,
  durationUnit: DurationUnit,
  targetPeriod: RatePeriod,
  basis: string
): number {
  if (targetPeriod === 'total') return 1;
  if (durationUnit === 'days' && targetPeriod === 'daily') return durationPeriods;
  if (durationUnit === 'weeks' && targetPeriod === 'weekly') return durationPeriods;
  if (durationUnit === 'months' && targetPeriod === 'monthly') return durationPeriods;
  if (durationUnit === 'years' && targetPeriod === 'annual') return durationPeriods;
  const years = durationInYears(durationPeriods, durationUnit, basis);
  return years * ratePeriodToAnnualMultiplier(targetPeriod, basis);
}

function compoundingPerYear(freq: string): number {
  if (freq === 'daily') return 365;
  if (freq === 'weekly') return 52;
  if (freq === 'quarterly') return 4;
  if (freq === 'annual') return 1;
  return 12;
}

export function normalizeFrequency(freq: CollectionFrequency): CollectionFrequency {
  if (freq === 'yearly') return 'annual';
  return freq;
}

export function calculateInterest(input: InterestInput): InterestResult {
  const P = roundMoney(Math.max(0, Number(input.principal) || 0));
  const pPaise = toPaise(P);
  const ratePct = Math.max(0, Number(input.rate) || 0);
  const rDecimal = ratePct / 100;
  const basis = input.calculationBasis ?? '30_360';
  const durationPeriods = Math.max(1, Math.round(Number(input.durationPeriods) || 1));
  const installmentCount = Math.max(1, Math.round(Number(input.installmentCount) || durationPeriods));
  const hasInterest = input.hasInterest !== false && input.method !== 'none';
  const effectiveMethod: InterestMethod = hasInterest ? input.method : 'none';
  const normalizedFreq = normalizeFrequency(input.collectionFrequency);

  const years = durationInYears(durationPeriods, input.durationUnit, basis);
  const annualMultiplier =
    input.ratePeriod === 'total'
      ? years > 0
        ? 1 / years
        : 1
      : ratePeriodToAnnualMultiplier(input.ratePeriod, basis);
  const annualEquivalentRate = hasInterest ? roundMoney(ratePct * annualMultiplier) : 0;
  const annualRateDecimal = annualEquivalentRate / 100;

  const matchingPeriods = periodsInUnit(durationPeriods, input.durationUnit, input.ratePeriod, basis);

  let totalInterestPaise = 0;
  let formulaDescription = '';
  const scheduleBreakdown: InterestBreakdownItem[] = [];

  if (!hasInterest || effectiveMethod === 'none') {
    const explicitTotal =
      input.totalExpectedRepayment !== undefined && Number.isFinite(Number(input.totalExpectedRepayment))
        ? toPaise(Math.max(0, Number(input.totalExpectedRepayment)))
        : pPaise;
    const targetPaise = Math.max(pPaise, explicitTotal);
    totalInterestPaise = Math.max(0, targetPaise - pPaise);
    formulaDescription =
      totalInterestPaise > 0
        ? `No-interest mode with agreed return: Expected ${fromPaise(targetPaise).toFixed(2)} − Given ${P.toFixed(2)} = Profit ${fromPaise(totalInterestPaise).toFixed(2)}`
        : `Interest-free repayment: Total Expected = Principal ${P.toFixed(2)}`;
  } else if (effectiveMethod === 'fixed_total_return') {
    const fallbackTotal =
      input.fixedInterestAmount !== undefined && Number.isFinite(Number(input.fixedInterestAmount))
        ? fromPaise(pPaise + toPaise(Math.max(0, Number(input.fixedInterestAmount))))
        : P;
    const explicitTotal =
      input.totalExpectedRepayment !== undefined && Number.isFinite(Number(input.totalExpectedRepayment))
        ? Number(input.totalExpectedRepayment)
        : fallbackTotal;
    const targetPaise = Math.max(pPaise, toPaise(Math.max(0, explicitTotal)));
    totalInterestPaise = Math.max(0, targetPaise - pPaise);
    formulaDescription = `Fixed Total Return: Expected ${fromPaise(targetPaise).toFixed(2)} − Actual Given ${P.toFixed(2)} = Profit ${fromPaise(totalInterestPaise).toFixed(2)}`;
  } else if (effectiveMethod === 'fixed') {
    const agreedProfit =
      input.fixedInterestAmount !== undefined && Number.isFinite(Number(input.fixedInterestAmount))
        ? Math.max(0, Number(input.fixedInterestAmount))
        : Math.max(0, (Number(input.totalExpectedRepayment) || P) - P);
    totalInterestPaise = toPaise(agreedProfit);
    formulaDescription = `Fixed agreed interest / profit = ${fromPaise(totalInterestPaise).toFixed(2)}`;
  } else if (effectiveMethod === 'percentage') {
    if (input.ratePeriod === 'total') {
      totalInterestPaise = Math.round(pPaise * rDecimal);
      formulaDescription = `Percentage-based (total): ${P.toFixed(2)} × ${ratePct}% = ${fromPaise(totalInterestPaise).toFixed(2)}`;
    } else {
      totalInterestPaise = Math.round(pPaise * rDecimal * matchingPeriods);
      formulaDescription = `Percentage-based (${input.ratePeriod}): ${P.toFixed(2)} × ${ratePct}% × ${matchingPeriods.toFixed(2)} periods = ${fromPaise(totalInterestPaise).toFixed(2)}`;
    }
  } else if (effectiveMethod === 'simple' || effectiveMethod === 'flat') {
    totalInterestPaise = Math.round(pPaise * rDecimal * matchingPeriods);
    formulaDescription = `I = ${P.toFixed(2)} × ${ratePct}% (${input.ratePeriod}) × ${matchingPeriods.toFixed(2)} periods = ${fromPaise(totalInterestPaise).toFixed(2)}`;
  } else if (effectiveMethod === 'compound') {
    const n = compoundingPerYear(input.compoundingFrequency ?? 'monthly');
    const amount = P * Math.pow(1 + annualRateDecimal / n, n * years);
    totalInterestPaise = Math.max(0, toPaise(amount) - pPaise);
    formulaDescription = `A = ${P.toFixed(2)} × (1 + ${(annualRateDecimal * 100).toFixed(2)}% / ${n})^(${n} × ${years.toFixed(2)})`;
  } else if (effectiveMethod === 'reducing_balance') {
    const freqPerYear =
      normalizedFreq === 'daily'
        ? 365
        : normalizedFreq === 'weekly'
          ? 52
          : normalizedFreq === 'annual'
            ? 1
            : normalizedFreq === 'custom'
              ? 365 / Math.max(1, input.customIntervalDays || 30)
              : 12;
    const periodicRate = annualRateDecimal / freqPerYear;
    let remainingPaise = pPaise;
    let totalIntPaise = 0;

    if (periodicRate === 0) {
      const basePrincipal = Math.floor(remainingPaise / installmentCount);
      for (let i = 1; i <= installmentCount; i++) {
        const pPart = i === installmentCount ? remainingPaise : basePrincipal;
        remainingPaise -= pPart;
        scheduleBreakdown.push({
          installmentNumber: i,
          scheduledPrincipal: fromPaise(pPart),
          scheduledInterest: 0,
          scheduledAmount: fromPaise(pPart),
          remainingPrincipalAfter: fromPaise(Math.max(0, remainingPaise)),
        });
      }
      totalInterestPaise = 0;
    } else {
      const factor = Math.pow(1 + periodicRate, installmentCount);
      const emi = (P * periodicRate * factor) / (factor - 1);
      const emiPaise = toPaise(emi);
      for (let i = 1; i <= installmentCount; i++) {
        const interestPaise = Math.round(remainingPaise * periodicRate);
        let principalPaise = emiPaise - interestPaise;
        if (i === installmentCount || principalPaise > remainingPaise) {
          principalPaise = remainingPaise;
        }
        remainingPaise = Math.max(0, remainingPaise - principalPaise);
        totalIntPaise += interestPaise;
        scheduleBreakdown.push({
          installmentNumber: i,
          scheduledPrincipal: fromPaise(principalPaise),
          scheduledInterest: fromPaise(interestPaise),
          scheduledAmount: fromPaise(principalPaise + interestPaise),
          remainingPrincipalAfter: fromPaise(remainingPaise),
        });
      }
      totalInterestPaise = totalIntPaise;
    }
    formulaDescription = `Reducing balance EMI at ${(periodicRate * 100).toFixed(3)}% per installment over ${installmentCount} installments`;
  }

  const totalInterest = fromPaise(totalInterestPaise);
  const totalRepaymentPaise = pPaise + totalInterestPaise;
  const totalRepayment = fromPaise(totalRepaymentPaise);

  // Build uniform paise-exact schedule for non-reducing methods.
  // Guarantees SUM(scheduledAmount) === totalRepayment exactly with remainder on final installment.
  if (scheduleBreakdown.length === 0) {
    let remP = pPaise;
    let remI = totalInterestPaise;
    let remTotal = totalRepaymentPaise;
    const baseTotal = Math.floor(totalRepaymentPaise / installmentCount);
    const baseP = Math.floor(pPaise / installmentCount);
    for (let i = 1; i <= installmentCount; i++) {
      if (i === installmentCount) {
        const pPart = remP;
        const iPart = remI;
        const amtPart = remTotal;
        remP = 0;
        remI = 0;
        remTotal = 0;
        scheduleBreakdown.push({
          installmentNumber: i,
          scheduledPrincipal: fromPaise(pPart),
          scheduledInterest: fromPaise(iPart),
          scheduledAmount: fromPaise(amtPart),
          remainingPrincipalAfter: 0,
        });
      } else {
        const amtPart = Math.min(baseTotal, remTotal);
        const pPart = Math.min(baseP, remP, amtPart);
        const iPart = amtPart - pPart;
        remP -= pPart;
        remI -= iPart;
        remTotal -= amtPart;
        scheduleBreakdown.push({
          installmentNumber: i,
          scheduledPrincipal: fromPaise(pPart),
          scheduledInterest: fromPaise(iPart),
          scheduledAmount: fromPaise(amtPart),
          remainingPrincipalAfter: fromPaise(Math.max(0, remP)),
        });
      }
    }
  }

  // Attach calendar due dates if startDate is supplied
  let firstDueDate: string | null = null;
  let finalDueDate: string | null = null;
  if (input.startDate && /^\d{4}-\d{2}-\d{2}/.test(input.startDate)) {
    const startClean = input.startDate.slice(0, 10);
    for (let i = 0; i < scheduleBreakdown.length; i++) {
      const due =
        i === 0
          ? startClean
          : addPeriod(startClean, normalizedFreq, i, input.customIntervalDays);
      scheduleBreakdown[i].scheduledDate = due;
    }
    firstDueDate = scheduleBreakdown[0]?.scheduledDate ?? null;
    finalDueDate = scheduleBreakdown[scheduleBreakdown.length - 1]?.scheduledDate ?? null;
  }

  const installmentAmount = scheduleBreakdown[0]?.scheduledAmount ?? totalRepayment;
  const finalInstallmentAmount =
    scheduleBreakdown[scheduleBreakdown.length - 1]?.scheduledAmount ?? totalRepayment;
  const finalInstallmentAdjusted =
    installmentCount > 1 && toPaise(finalInstallmentAmount) !== toPaise(installmentAmount);

  const totalDays = Math.max(1, years * (basis === '30_360' ? 360 : 365));
  const dailyInterest = roundMoney(totalInterest / totalDays);
  const weeklyInterest = roundMoney(dailyInterest * 7);
  const monthlyInterest = roundMoney(totalInterest / Math.max(1 / 12, years * 12));
  const annualInterest = roundMoney(totalInterest / Math.max(1 / 365, years));

  return {
    principal: P,
    actualGiven: P,
    hasInterest,
    method: effectiveMethod,
    rate: hasInterest ? ratePct : 0,
    ratePeriod: input.ratePeriod,
    annualEquivalentRate,
    dailyInterest,
    weeklyInterest,
    monthlyInterest,
    annualInterest,
    totalInterest,
    fixedProfit: totalInterest,
    totalRepayment,
    installmentCount,
    installmentAmount,
    finalInstallmentAmount,
    finalInstallmentAdjusted,
    firstDueDate,
    finalDueDate,
    expectedCompletionDate: finalDueDate,
    formulaDescription,
    scheduleBreakdown,
  };
}
