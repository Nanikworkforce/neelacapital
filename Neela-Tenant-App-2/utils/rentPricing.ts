type Priced = {
  price?: number;
  priceWithUtilities?: number | null;
  furnishingType?: string;
  deposit?: number;
};

export type UtilitiesMode = 'included' | 'optional' | 'none';

export function utilitiesMode(item: Priced): UtilitiesMode {
  const base = Number(item.price || 0);
  const withUtils = Number(item.priceWithUtilities || 0);
  if (!withUtils) return 'none';
  return withUtils === base ? 'included' : 'optional';
}

export function isFullyFurnished(furnishingType?: string): boolean {
  return /full/i.test(furnishingType || '');
}

/** Half a month's rent; a full month for fully furnished units. */
export function standardDeposit(item: Priced): number {
  if (item.deposit != null) return item.deposit;
  const base = Number(item.price || 0);
  return isFullyFurnished(item.furnishingType) ? base : Math.round(base * 50) / 100;
}

export function formatUsd(amount: number): string {
  return `$${amount.toLocaleString('en-US', {
    minimumFractionDigits: amount % 1 ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}
