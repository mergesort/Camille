// Keep decimal text until display or logging. Binary floats can leave a tiny
// remainder after subtraction that the topic parser cannot read back.
export function parseHours(value: string): string | undefined {
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value)) return;
  const plain = value.replaceAll(',', '').replace(/^0+(?=\d)/, '');
  if (!Number.isFinite(Number(plain))) return;
  return plain.includes('.') ? plain.replace(/0+$/, '').replace(/\.$/, '') : plain;
}

export function adjustHours(current: string, operator: string, amount: string): string | undefined {
  const [whole = '0', fraction = ''] = current.split('.');
  const [units = '0', part = ''] = amount.split('.');
  const scale = Math.max(fraction.length, part.length);
  const total = BigInt(whole + fraction.padEnd(scale, '0'));
  const delta = BigInt(units + part.padEnd(scale, '0'));
  const updated = operator === '+' ? total + delta : total - delta;
  if (updated < 0n) return;
  if (!scale) return updated.toString();
  const digits = updated.toString().padStart(scale + 1, '0');
  const decimals = digits.slice(-scale).replace(/0+$/, '');
  return digits.slice(0, -scale) + (decimals ? '.' + decimals : '');
}

export function hourUnit(value: string) {
  return value === '1' ? 'hour' : 'hours';
}
