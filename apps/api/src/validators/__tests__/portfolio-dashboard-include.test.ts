import { describe, expect, it } from 'vitest';

import { dashboardOptionsFrom, getAggregateDashboardRequestSchema, getPortfolioDashboardRequestSchema } from '../portfolio';

/*
 * The dashboards' opt-in summary fields. A client newer than the server asks for fields the server
 * does not know: it still gets its dashboard, with the fields the server knows.
 */
describe('the dashboard include parameter', () => {
  const aggregate = (include: string) => getAggregateDashboardRequestSchema.safeParse({ query: { include } });
  const single = (include: string) => getPortfolioDashboardRequestSchema.safeParse({ params: { portfolioId: 7 }, query: { include } });

  it('accepts a name it does not know, on either dashboard, and keeps the ones it does', () => {
    const include = 'feeConversion,periodReturns,somethingNewer';

    expect(aggregate(include).success).toBe(true);
    expect(single(include).success).toBe(true);
    expect(dashboardOptionsFrom(include)).toEqual({ includeCompleteness: false, includeFeeConversion: true, includePeriodReturns: true });
  });

  it('reads completeness when asked', () => {
    expect(dashboardOptionsFrom('feeConversion,periodReturns,completeness')).toMatchObject({ includeCompleteness: true });
  });

  it.each(['', 'a,,b', 'periodReturns;drop', 'x'.repeat(201)])('still refuses a malformed value: %j', (include) => {
    expect(aggregate(include).success).toBe(false);
  });
});
