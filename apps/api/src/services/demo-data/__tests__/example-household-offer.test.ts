import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { exampleHouseholdOffer } from '@service/demo-data/example-household.service';

const household = { appuserKey: 1, tenantKey: 1 };

describe('whether GET /v1/instance offers example data', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('looks the household up once a minute at most, however many ask', async () => {
    const find = vi.fn().mockResolvedValueOnce(household).mockResolvedValue(null);
    const isOffered = exampleHouseholdOffer(find);

    expect(await Promise.all([isOffered(), isOffered(), isOffered()])).toEqual([true, true, true]);
    vi.advanceTimersByTime(59_000);
    expect(await isOffered()).toBe(true);
    expect(find).toHaveBeenCalledOnce();

    vi.advanceTimersByTime(1_000);
    expect(await isOffered()).toBe(false);
    expect(await isOffered()).toBe(false);
    expect(find).toHaveBeenCalledTimes(2);
  });

  it('does not remember a lookup that failed', async () => {
    const find = vi.fn().mockRejectedValueOnce(new Error('connection refused')).mockResolvedValue(household);
    const isOffered = exampleHouseholdOffer(find);

    await expect(isOffered()).rejects.toThrow('connection refused');
    expect(await isOffered()).toBe(true);
  });
});
