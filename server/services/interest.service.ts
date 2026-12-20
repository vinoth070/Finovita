import { fromPaise, roundMoney, toPaise } from '../utils/money.ts';

export type InterestMethod = 'simple' | 'compound' | 'flat' | 'reducing_balance' | 'fixed';
export type RatePeriod = 'daily' | 'weekly' | 'monthly' | 'annual';
export type DurationUnit = 'days' | 'weeks' | 'months' | 'years';
export type CollectionFrequency = 'daily' | 'weekly' | 'monthly' | 'custom';

export interface InterestInput {
  principal: number;
  method: InterestMethod;
  rate: number; // Percentage, e.g. 2 means 2%
  ratePeriod: RatePeriod;
  compoundingFrequency?: 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'annual';
  calculationBasis?: '30_360' | 'actual_365' | 'exact_periods';
  fixedInterestAmount?: number;
  durationPeriods: number;
  durationUnit: DurationUnit;
  collectionFrequency: CollectionFrequency;
  installmentCount?: number;
}

export interface InterestBreakdownItem {
  installmentNumber: number;
  scheduledPrincipal: number;
  scheduledInterest: number;
  scheduledAmount: number;
  remainingPrincipalAfter: number;
}

export interface InterestResult {
  principal: number;
  method: InterestMethod;
  rate: number;
  ratePeriod: RatePeriod;
  annualEquivalentRate: number;
  dailyInterest: number;
  weeklyInterest: number;
  monthlyInterest: number;
  annualInterest: number;
  totalInterest: number;
  totalRepayment: number;
  installmentCount: number;
  installmentAmount: number;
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

function periodsInUnit(durationPeriods: number, durationUnit: DurationUnit, targetPeriod: RatePeriod, basis: string): number {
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

export function calculateInterest(input: InterestInput): InterestResult {
  const P = roundMoney(Math.max(0, input.principal));
  const ratePct = Math.max(0, Number(input.rate) || 0);
  const rDecimal = ratePct / 100;
  const basis = input.calculationBasis ?? '30_360';
  const durationPeriods = Math.max(1, Math.round(input.durationPeriods || 1));
  const installmentCount = Math.max(1, Math.round(input.installmentCount || durationPeriods));

  const annualMultiplier = ratePeriodToAnnualMultiplier(input.ratePeriod, basis);
  const annualEquivalentRate = roundMoney(ratePct * annualMultiplier);
  const annualRateDecimal = annualEquivalentRate / 100;

  const matchingPeriods = periodsInUnit(durationPeriods, input.durationUnit, input.ratePeriod, basis);
  const years = durationInYears(durationPeriods, input.durationUnit, basis);

  let totalInterest = 0;
  let formulaDescription = '';
  const scheduleBreakdown: InterestBreakdownItem[] = [];

  if (input.method === 'fixed') {
    totalInterest = roundMoney(Math.max(0, input.fixedInterestAmount ?? 0));
    formulaDescription = `Fixed agreed interest = ${totalInterest.toFixed(2)}`;
  } else if (input.method === 'simple' || input.method === 'flat') {
    // I = P * R * T where R is decimal for stated ratePeriod and T is matching period count
    totalInterest = roundMoney(P * rDecimal * matchingPeriods);
    formulaDescription = `I = ${P.toFixed(2)} × ${ratePct}% (${input.ratePeriod}) × ${matchingPeriods.toFixed(2)} periods = ${totalInterest.toFixed(2)}`;
  } else if (input.method === 'compound') {
    const n = compoundingPerYear(input.compoundingFrequency ?? 'monthly');
    const amount = P * Math.pow(1 + annualRateDecimal / n, n * years);
    totalInterest = roundMoney(Math.max(0, amount - P));
    formulaDescription = `A = ${P.toFixed(2)} × (1 + ${(annualRateDecimal * 100).toFixed(2)}% / ${n})^(${n} × ${years.toFixed(2)})`;
  } else if (input.method === 'reducing_balance') {
    const freqPerYear =
      input.collectionFrequency === 'daily'
        ? 365
        : input.collectionFrequency === 'weekly'
          ? 52
          : 12;
    const periodicRate = annualRateDecimal / freqPerYear;
    let remainingPaise = toPaise(P);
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
    } else {
      const emi = (P * periodicRate * Math.pow(1 + periodicRate, installmentCount)) / (Math.pow(1 + periodicRate, installmentCount) - 1);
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
      totalInterest = fromPaise(totalIntPaise);
    }
    formulaDescription = `Reducing balance EMI at ${(periodicRate * 100).toFixed(3)}% per installment over ${installmentCount} installments`;
  }

  const totalRepayment = roundMoney(P + totalInterest);

  // Build uniform schedule for non-reducing methods
  if (scheduleBreakdown.length === 0) {
    let remP = toPaise(P);
    let remI = toPaise(totalInterest);
    const baseP = Math.floor(remP / installmentCount);
    const baseI = Math.floor(remI / installmentCount);
    for (let i = 1; i <= installmentCount; i++) {
      const pPart = i === installmentCount ? remP : baseP;
      const iPart = i === installmentCount ? remI : baseI;
      remP -= pPart;
      remI -= iPart;
      scheduleBreakdown.push({
        installmentNumber: i,
        scheduledPrincipal: fromPaise(pPart),
        scheduledInterest: fromPaise(iPart),
        scheduledAmount: fromPaise(pPart + iPart),
        remainingPrincipalAfter: fromPaise(Math.max(0, remP)),
      });
    }
  }

  const installmentAmount = scheduleBreakdown[0]?.scheduledAmount ?? totalRepayment;
  const totalDays = Math.max(1, years * (basis === '30_360' ? 360 : 365));
  const dailyInterest = roundMoney(totalInterest / totalDays);
  const weeklyInterest = roundMoney(dailyInterest * 7);
  const monthlyInterest = roundMoney(totalInterest / Math.max(1 / 12, years * 12));
  const annualInterest = roundMoney(totalInterest / Math.max(1 / 365, years));

  return {
    principal: P,
    method: input.method,
    rate: ratePct,
    ratePeriod: input.ratePeriod,
    annualEquivalentRate,
    dailyInterest,
    weeklyInterest,
    monthlyInterest,
    annualInterest,
    totalInterest,
    totalRepayment,
    installmentCount,
    installmentAmount,
    formulaDescription,
    scheduleBreakdown,
  };
}
