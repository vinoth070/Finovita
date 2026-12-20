export function toPaise(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const num = typeof value === 'number' ? value : Number(String(value).replace(/,/g, ''));
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100);
}

export function fromPaise(paise: number): number {
  return Math.round(paise) / 100;
}

export function roundMoney(value: string | number | null | undefined): number {
  return fromPaise(toPaise(value));
}

export function moneyStr(value: string | number | null | undefined): string {
  return roundMoney(value).toFixed(2);
}

export function addMoney(a: string | number, b: string | number): number {
  return fromPaise(toPaise(a) + toPaise(b));
}

export function subMoney(a: string | number, b: string | number): number {
  return fromPaise(toPaise(a) - toPaise(b));
}

export function mulMoney(amount: string | number, factor: number): number {
  if (!Number.isFinite(factor)) return 0;
  return fromPaise(Math.round(toPaise(amount) * factor));
}

export function num(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function safePercent(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((part / total) * 10000) / 100));
}
