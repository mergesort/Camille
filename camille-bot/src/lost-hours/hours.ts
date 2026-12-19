import Big from 'big.js';

// Commands and channel totals use the same decimal and thousands separators.
export function parseHours(value: string) {
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value)) return;
  const digits = value.replaceAll(',', '');
  if (!Number.isFinite(Number(digits))) return;
  return new Big(digits);
}

export function hourUnit(value: Big) {
  return value.eq(1) ? 'hour' : 'hours';
}
