import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  find: vi.fn(),
  getAppuserTenantByAppuser: vi.fn(),
  nativeDelete: vi.fn(),
}));

vi.mock('@app/app', () => ({
  DI: {
    em: {
      find: mocks.find,
      getRepository: () => ({ getAppuserTenantByAppuser: mocks.getAppuserTenantByAppuser }),
      nativeDelete: mocks.nativeDelete,
    },
  },
}));

function fakeRes() {
  const json = vi.fn();
  const sendStatus = vi.fn();
  return { json, res: { json, sendStatus } as unknown as Response, sendStatus };
}

const appuser = { appuserKey: 42 };
const tenant = { tenantKey: 1 };

describe('watchlist controller', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAppuserTenantByAppuser.mockResolvedValue({ tenantKey: tenant });
  });

  describe('getWatchlist', () => {
    it('returns the user symbols, scoped to the appuser + tenant, in insertion order', async () => {
      const { getWatchlist } = await import('../watchlist');
      mocks.find.mockResolvedValueOnce([{ symbol: 'AAPL' }, { symbol: 'MSFT' }]).mockResolvedValueOnce([]);
      const { json, res } = fakeRes();
      const req = { user: appuser } as unknown as Request;

      await getWatchlist(req, res);

      expect(mocks.find).toHaveBeenCalledWith(
        expect.anything(),
        { appuserKey: appuser, tenantKey: tenant },
        { orderBy: { createdAt: 'asc' } },
      );
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ symbols: ['AAPL', 'MSFT'] }));
    });

    it("gives each symbol its known asset's logo, and null where none is known", async () => {
      const { getWatchlist } = await import('../watchlist');
      mocks.find
        .mockResolvedValueOnce([{ symbol: 'AAPL' }, { symbol: 'ZZZZ' }])
        .mockResolvedValueOnce([{ logoUrl: 'https://cdn.example/aapl.png', symbol: 'AAPL' }]);
      const { json, res } = fakeRes();

      await getWatchlist({ user: appuser } as unknown as Request, res);

      expect(json).toHaveBeenCalledWith({
        items: [
          { logoUrl: 'https://cdn.example/aapl.png', symbol: 'AAPL' },
          { logoUrl: null, symbol: 'ZZZZ' },
        ],
        symbols: ['AAPL', 'ZZZZ'],
      });
    });

    it('does not look up logos for an empty list', async () => {
      const { getWatchlist } = await import('../watchlist');
      mocks.find.mockResolvedValueOnce([]);
      const { json, res } = fakeRes();

      await getWatchlist({ user: appuser } as unknown as Request, res);

      expect(mocks.find).toHaveBeenCalledTimes(1);
      expect(json).toHaveBeenCalledWith({ items: [], symbols: [] });
    });
  });

  describe('removeFromWatchlist', () => {
    it('hard-deletes the scoped row (uppercased) and 204s', async () => {
      const { removeFromWatchlist } = await import('../watchlist');
      const { res, sendStatus } = fakeRes();
      const req = { params: { symbol: 'aapl' }, user: appuser } as unknown as Request;

      await removeFromWatchlist(req, res);

      expect(mocks.nativeDelete).toHaveBeenCalledWith(
        expect.anything(),
        { appuserKey: appuser, symbol: 'AAPL', tenantKey: tenant },
      );
      expect(sendStatus).toHaveBeenCalledWith(204);
    });
  });
});
