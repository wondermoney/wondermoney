import Big from 'big.js';

// Both the monthly story and the in-app review require a meaningful move in
// the comparison currency as well as a percentage change.
const RELATIVE_CHANGE_THRESHOLD = new Big(0.1);
const ABSOLUTE_CHANGE_THRESHOLD = new Big(2);

export function isMaterialRecurringChange(previous: Big, current: Big): boolean {
  const absoluteDelta = current.minus(previous).abs();
  const relativeDelta = previous.gt(0) ? absoluteDelta.div(previous) : new Big(0);
  return relativeDelta.gte(RELATIVE_CHANGE_THRESHOLD) && absoluteDelta.gte(ABSOLUTE_CHANGE_THRESHOLD);
}
