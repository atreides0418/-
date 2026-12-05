export function parseWonPrice(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && (!Number.isSafeInteger(value) || value < 0)) {
    throw new RangeError('PRICE_MUST_BE_NONNEGATIVE_INTEGER');
  }
  if (!['number', 'string', 'bigint'].includes(typeof value) || !/^\d+$/.test(String(value))) {
    throw new RangeError('PRICE_MUST_BE_NONNEGATIVE_INTEGER');
  }
  const amount = BigInt(value);
  if (amount > 9223372036854775807n) throw new RangeError('PRICE_OUT_OF_RANGE');
  return amount.toString();
}
