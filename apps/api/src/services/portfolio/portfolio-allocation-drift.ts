import { allocationGuidance } from '@wondermoney/shared';

export interface AssetClassDrift {
  assetClass: string;
  currentPct: number;
  driftPts: number;
  targetPct: number;
}

export function computeAllocationDrift(
  currentByAssetClass: Record<string, number>,
  targetByAssetClass: Record<string, number>,
): AssetClassDrift[] {
  const assetClasses = new Set([...Object.keys(currentByAssetClass), ...Object.keys(targetByAssetClass)]);

  return Array.from(assetClasses).map((assetClass) => {
    const currentPct = currentByAssetClass[assetClass] ?? 0;
    const targetPct = targetByAssetClass[assetClass] ?? 0;
    return { assetClass, currentPct, driftPts: currentPct - targetPct, targetPct };
  });
}

/**
 * The sentence under a portfolio's targets, in English only, for clients older than their own
 * translated one: web and mobile word it from the same rows (`allocationGuidance`).
 */
export function generateGuidanceText(driftRows: AssetClassDrift[]): null | string {
  const guidance = allocationGuidance(driftRows);
  if (!guidance) return null;

  const named =
    guidance.kind === 'one'
      ? guidance.assetClass
      : guidance.kind === 'two'
        ? `${guidance.first} and ${guidance.second}`
        : 'your underweight asset classes';

  return `Directing future contributions toward ${named} could reduce this drift over time.`;
}
