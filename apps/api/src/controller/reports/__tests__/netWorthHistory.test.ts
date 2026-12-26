import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ find: vi.fn(), getNetWorthHistory: vi.fn() }));

vi.mock('@app/database/di', () => ({
  DI: { em: { find: mocks.find } },
}));
vi.mock('@service/net-worth/net-worth.service', () => ({
  default: { getNetWorthHistory: mocks.getNetWorthHistory },
}));
vi.mock('@validators/parser', () => ({
  zParse: vi.fn((_schema: unknown, req: unknown) => Promise.resolve(req)),
}));

import { zParse } from '@validators/parser';

import { getNetWorthHistoryReport, getNetWorthHistoryReportCsv } from '../netWorthHistory';

const makeRequest = (query: Record<string, unknown> = {}) =>
  ({ query, tenant: { tenantKey: 113 }, user: { appuserKey: 71 } }) as unknown as Request;

const makeResponse = () => ({ json: vi.fn() }) as unknown as Response;

describe('getNetWorthHistoryReport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getNetWorthHistory.mockResolvedValue({
      currencyCode: 'EUR',
      granularity: 'monthly',
      points: [],
      readiness: 'empty',
    });
  });

  it('maps net-worth history points to the report shape with first-of-month dates', async () => {
    mocks.getNetWorthHistory.mockResolvedValue({
      currencyCode: 'EUR',
      granularity: 'monthly',
      points: [
        { accountsTotal: 800, date: '2026-06-30', isComplete: true, loansTotal: 0, portfoliosTotal: 200, totalNetWorth: 1000 },
        { accountsTotal: 1300, date: '2026-07-31', isComplete: true, loansTotal: 100, portfoliosTotal: 300, totalNetWorth: 1500 },
      ],
      readiness: 'ready',
    });

    const res = makeResponse();
    await getNetWorthHistoryReport(makeRequest(), res);

    expect(mocks.getNetWorthHistory).toHaveBeenCalledWith({ appuserKey: 71 }, expect.objectContaining({ granularity: 'monthly', months: 12 }));
    expect(res.json).toHaveBeenCalledWith({
      currencyCode: 'EUR',
      data: [
        { breakdown: { assets: 1000, liabilities: 0 }, date: '2026-06-01T00:00:00.000Z', isComplete: true, netWorth: 1000, unknownTotals: [] },
        { breakdown: { assets: 1600, liabilities: 100 }, date: '2026-07-01T00:00:00.000Z', isComplete: true, netWorth: 1500, unknownTotals: [] },
      ],
      filters: expect.any(Object),
      generatedAt: expect.any(String),
    });
  });

  it('excludes points before the fromDate month', async () => {
    mocks.getNetWorthHistory.mockResolvedValue({
      currencyCode: 'EUR',
      granularity: 'monthly',
      points: [
        { accountsTotal: 800, date: '2026-06-30', isComplete: true, loansTotal: 0, portfoliosTotal: 200, totalNetWorth: 1000 },
        { accountsTotal: 1300, date: '2026-07-31', isComplete: true, loansTotal: 100, portfoliosTotal: 300, totalNetWorth: 1500 },
      ],
      readiness: 'ready',
    });

    const res = makeResponse();
    await getNetWorthHistoryReport(makeRequest({ fromDate: '2026-07-01T00:00:00.000Z' }), res);

    const { data } = (res.json as ReturnType<typeof vi.fn>).mock.calls[0]![0] as { data: { date: string }[] };
    expect(data).toHaveLength(1);
    expect(data[0]?.date).toBe('2026-07-01T00:00:00.000Z');
  });

  it('reads the range on the calendar the request names', async () => {
    const query = { timezone: 'America/Sao_Paulo', toDate: '2026-09-01T02:59:59.999Z' };
    await getNetWorthHistoryReport(makeRequest(query), makeResponse());
    expect(mocks.getNetWorthHistory).toHaveBeenLastCalledWith({ appuserKey: 71 }, expect.objectContaining({ timeZone: 'America/Sao_Paulo' }));
  });

  describe('when the request names no time zone and the schema fills one in', () => {
    const query = { toDate: '2026-08-31T23:59:59.999Z' };
    const res = () => ({ json: vi.fn(), send: vi.fn(), setHeader: vi.fn() }) as unknown as Response;

    beforeEach(() => {
      vi.mocked(zParse).mockResolvedValueOnce({ query: { ...query, timezone: 'Europe/Lisbon' } });
    });

    it('reads the range as unzoned, and still says which calendar it answered in', async () => {
      const response = res();
      await getNetWorthHistoryReport(makeRequest(query), response);

      expect(mocks.getNetWorthHistory).toHaveBeenLastCalledWith({ appuserKey: 71 }, expect.objectContaining({ timeZone: undefined }));
      expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ filters: { ...query, timezone: 'Europe/Lisbon' } }));
    });

    it('reads the CSV range the same way', async () => {
      await getNetWorthHistoryReportCsv(makeRequest(query), res());

      expect(mocks.getNetWorthHistory).toHaveBeenLastCalledWith({ appuserKey: 71 }, expect.objectContaining({ timeZone: undefined }));
    });
  });

  describe('a month known only in part', () => {
    beforeEach(() => {
      mocks.getNetWorthHistory.mockResolvedValue({
        currencyCode: 'EUR',
        points: [
          { accountsTotal: 800, date: '2026-06-30', isComplete: true, loansTotal: 0, portfoliosTotal: 200, totalNetWorth: 1000 },
          { accountsTotal: 900, date: '2026-07-31', isComplete: false, loansTotal: 0, portfoliosTotal: null, totalNetWorth: 900, uncounted: [] },
        ],
      });
    });
    const rowsFor = async (query: Record<string, unknown>) => {
      const res = makeResponse();
      await getNetWorthHistoryReport(makeRequest(query), res);
      return (res.json as ReturnType<typeof vi.fn>).mock.calls[0]![0] as { data: { isComplete: boolean; netWorth: number }[]; filters: object };
    };

    it('is left out for a client that does not say it can mark one', async () => {
      expect((await rowsFor({})).data.map((row) => row.netWorth)).toEqual([1000]);
    });

    it('is sent, marked, to one that asks for it', async () => {
      const { data, filters } = await rowsFor({ includeIncomplete: true });
      expect(data.map((row) => [row.netWorth, row.isComplete])).toEqual([[1000, true], [900, false]]);
      expect(filters).toEqual({});
    });

    it('is in the CSV, which marks it', async () => {
      const res = { send: vi.fn(), setHeader: vi.fn() };
      await getNetWorthHistoryReportCsv(makeRequest(), res as unknown as Response);
      expect(res.send.mock.calls[0]![0]).toContain('2026-07-01T00:00:00.000Z,900.00,900.00,0.00,EUR,false');
    });
  });

  describe('a total of which nothing is known', () => {
    beforeEach(() => {
      mocks.getNetWorthHistory.mockResolvedValue({
        currencyCode: 'EUR',
        points: [{ accountsTotal: null, date: '2026-06-30', isComplete: false, loansTotal: 50, manualAssetsTotal: 0, portfoliosTotal: null, totalNetWorth: -50, uncounted: ['manualAssets'] },
          { accountsTotal: 900, date: '2026-07-31', isComplete: false, loansTotal: null, manualAssetsTotal: 0, portfoliosTotal: 0, totalNetWorth: 900, uncounted: ['manualAssets', 'portfolios'] }],
      });
    });

    it('stays a number for installed apps, and is named beside them', async () => {
      const res = makeResponse();
      await getNetWorthHistoryReport(makeRequest({ includeIncomplete: true }), res);
      const { data } = (res.json as ReturnType<typeof vi.fn>).mock.calls[0]![0] as { data: { breakdown: object; unknownTotals: string[] }[] };
      expect(data.map(({ breakdown, unknownTotals }) => ({ breakdown, unknownTotals }))).toEqual([
        { breakdown: { assets: 0, liabilities: 50 }, unknownTotals: ['assets'] },
        { breakdown: { assets: 900, liabilities: 0 }, unknownTotals: ['liabilities'] },
      ]);
    });

    it('is an empty cell in the CSV', async () => {
      const res = { send: vi.fn(), setHeader: vi.fn() };
      await getNetWorthHistoryReportCsv(makeRequest(), res as unknown as Response);
      expect(res.send.mock.calls[0]![0]).toContain('2026-06-01T00:00:00.000Z,-50.00,,50.00,EUR,false');
      expect(res.send.mock.calls[0]![0]).toContain('2026-07-01T00:00:00.000Z,900.00,900.00,,EUR,false');
    });
  });

  it('passes the authenticated user to the net-worth service for privacy scoping', async () => {
    await getNetWorthHistoryReport(makeRequest(), makeResponse());

    expect(mocks.getNetWorthHistory).toHaveBeenCalledWith({ appuserKey: 71 }, expect.anything());
  });

  it('returns an empty dataset when there are no history points', async () => {
    const res = makeResponse();
    await getNetWorthHistoryReport(makeRequest(), res);

    expect(res.json).toHaveBeenCalledWith({ currencyCode: 'EUR', data: [], filters: expect.any(Object), generatedAt: expect.any(String) });
  });
});
