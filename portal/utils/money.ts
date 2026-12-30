/** $1,500.00 style amounts, whether or not there are cents. */
export const money = (value: number | string | null | undefined): string =>
  (Number(value) || 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
