import { describe, expect, it } from 'vitest';

import { analyticsSuperProperties, toAnalyticsEnvironment } from '../../lib/analytics';

describe('analytics super properties', () => {
  it.each([
    ['production', 'production'],
    [' Staging ', 'staging'],
    ['development', 'development'],
    ['test', 'development'],
    ['local', 'development'],
    ['preview', 'development'],
    [undefined, 'development'],
  ] as const)('reads the environment %s as %s', (value, environment) => {
    expect(toAnalyticsEnvironment(value)).toBe(environment);
  });

  it('names the app, the surface and the environment', () => {
    expect(analyticsSuperProperties('server', 'staging')).toEqual({ app: 'wondermoney', environment: 'staging', surface: 'server' });
  });
});
