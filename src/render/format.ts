const HASHRATE_UNITS = ['H/s', 'kH/s', 'MH/s', 'GH/s', 'TH/s', 'PH/s'] as const;
const UNIT_STEP = 1000;
const DECIMALS = 2;

/** Integer with Indonesian thousand separators: 1169998 -> "1.169.998". */
export function formatThousands(value: bigint | number): string {
  return BigInt(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** Decimal number with a comma as decimal separator: 81.234 -> "81,23". */
export function formatDecimal(value: number, decimals = DECIMALS): string {
  const [whole = '0', fraction] = value.toFixed(decimals).split('.');
  const grouped = formatThousands(BigInt(whole));
  return fraction ? `${grouped},${fraction}` : grouped;
}

/** Picks the largest unit that keeps the value >= 1: 81234 -> "81,23 kH/s". */
export function formatHashrate(hashesPerSecond: number): string {
  let value = hashesPerSecond;
  let unitIndex = 0;
  while (value >= UNIT_STEP && unitIndex < HASHRATE_UNITS.length - 1) {
    value /= UNIT_STEP;
    unitIndex += 1;
  }
  const decimals = unitIndex === 0 ? 0 : DECIMALS;
  return `${formatDecimal(value, decimals)} ${HASHRATE_UNITS[unitIndex]}`;
}
