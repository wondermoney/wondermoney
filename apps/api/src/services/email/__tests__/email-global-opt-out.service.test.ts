import { createHmac } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/postgresql';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { EmailGlobalOptOutService, type EmailOptOutTokenCategory, GLOBAL_EMAIL_OPT_OUT_CATEGORY, INVALID_EMAIL_OPT_OUT_TOKEN } from '../email-global-opt-out.service';
import { EmailCategory } from '../email-preferences';

const secret = 'a-secure-test-secret-that-is-longer-than-32-characters';
const now = new Date('2026-07-18T10:00:00.000Z');
const ALL_TOKEN_CATEGORIES: readonly EmailOptOutTokenCategory[] = [...Object.values(EmailCategory), GLOBAL_EMAIL_OPT_OUT_CATEGORY];

/** A category link as emails carried it before tokens were sealed: a readable payload and its signature. */
function signedCategoryToken(payload: Record<string, unknown>, signingSecret = secret): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${encoded}.${createHmac('sha256', signingSecret).update(encoded).digest('base64url')}`;
}

describe('EmailGlobalOptOutService', () => {
  const execute = vi.fn();
  /** What `tx.getTransactionContext()` hands back: every statement must run on it, inside the transaction. */
  const TX_CONTEXT = { transaction: 'opt-out' };
  const tx = { getConnection: () => ({ execute }), getTransactionContext: () => TX_CONTEXT };
  const transactional = vi.fn((callback: (em: typeof tx) => Promise<void>) => callback(tx));
  const service = new EmailGlobalOptOutService({ em: { transactional } as unknown as EntityManager, now: () => now, secret });

  beforeEach(() => {
    vi.clearAllMocks();
    execute.mockImplementation((sql: string) => Promise.resolve(sql.startsWith('select') ? { appuserKey: 42 } : undefined));
  });

  it('generates and validates a versioned expiring token', () => {
    const token = service.generateToken(42, 60);
    expect(service.validateToken(token)).toEqual({ exp: Math.floor(now.getTime() / 1000) + 60, sub: 42, v: 1 });
  });

  it.each(['malformed', 'tampered'])('returns the same safe 4xx for a %s token', (kind) => {
    const token = kind === 'malformed' ? 'not-a-token' : `${service.generateToken(42, 60)}x`;
    expect(() => service.validateToken(token)).toThrow(INVALID_EMAIL_OPT_OUT_TOKEN);
  });

  it('rejects expired tokens and unknown signed versions', () => {
    expect(() => service.validateToken(service.generateToken(42, 1))).not.toThrow();
    const expired = new EmailGlobalOptOutService({ em: {} as unknown as EntityManager, now: () => new Date(now.getTime() + 2_000), secret });
    expect(() => expired.validateToken(service.generateToken(42, 1))).toThrow(INVALID_EMAIL_OPT_OUT_TOKEN);

    const encoded = Buffer.from(JSON.stringify({ exp: Math.floor(now.getTime() / 1000) + 60, sub: 42, v: 2 })).toString('base64url');
    const signature = createHmac('sha256', secret).update(encoded).digest('base64url');
    expect(() => service.validateToken(`${encoded}.${signature}`)).toThrow(INVALID_EMAIL_OPT_OUT_TOKEN);
  });

  it('idempotently disables both streams for the account', async () => {
    const token = service.generateToken(42);

    await service.applyGlobalOptOut(token);
    await service.applyGlobalOptOut(token);

    expect(execute).toHaveBeenCalledTimes(4);
    expect(execute.mock.calls[0]?.[0]).toContain('for update');
    expect(execute.mock.calls[1]?.[0]).toContain('"budget_alerts_enabled" = false, "weekly_insights_enabled" = false');
    expect(execute.mock.calls[2]?.[0]).toContain('for update');
    expect(execute.mock.calls[3]?.[0]).toContain('"budget_alerts_enabled" = false, "weekly_insights_enabled" = false');
  });

  it('does not reveal whether a valid token identifies an existing account', async () => {
    execute.mockResolvedValue(undefined);
    await expect(service.applyGlobalOptOut(service.generateToken(404))).resolves.toBeUndefined();
    expect(execute).toHaveBeenCalledOnce();
  });

  describe('category tokens', () => {
    it('round-trips a category token carrying its category', () => {
      const token = service.generateCategoryToken(42, EmailCategory.GROWTH, 60);
      expect(service.validateToken(token)).toEqual({ cat: EmailCategory.GROWTH, exp: Math.floor(now.getTime() / 1000) + 60, sub: 42, v: 3 });
    });

    it('round-trips the global sentinel category', () => {
      const token = service.generateCategoryToken(42, GLOBAL_EMAIL_OPT_OUT_CATEGORY, 60);
      expect(service.validateToken(token)).toEqual({ cat: 'all', exp: Math.floor(now.getTime() / 1000) + 60, sub: 42, v: 3 });
    });

    it('rejects an unknown category at generation time', () => {
      expect(() => service.generateCategoryToken(42, 'NOT_A_CATEGORY' as unknown as Parameters<EmailGlobalOptOutService['generateCategoryToken']>[1])).toThrow(INVALID_EMAIL_OPT_OUT_TOKEN);
    });

    it('applies a category token by disabling only that category flag', async () => {
      await service.applyOptOut(service.generateCategoryToken(42, EmailCategory.GROWTH));

      expect(execute).toHaveBeenCalledTimes(2);
      expect(execute.mock.calls[0]?.[0]).toContain('for update');
      const updateSql = execute.mock.calls[1]?.[0] as string;
      expect(updateSql).toContain('"growth_emails_enabled"');
      expect(updateSql).not.toContain('budget_alerts_enabled');
      expect(updateSql).not.toContain('weekly_insights_enabled');
    });

    it('is idempotent when applying the same category token twice', async () => {
      const token = service.generateCategoryToken(42, EmailCategory.ACCOUNT_RECOVERY);
      await service.applyOptOut(token);
      await service.applyOptOut(token);
      expect(execute).toHaveBeenCalledTimes(4);
    });

    it('applies the global sentinel by setting marketingOptOut on the appuser, not a preference row', async () => {
      await service.applyOptOut(service.generateCategoryToken(42, GLOBAL_EMAIL_OPT_OUT_CATEGORY));

      expect(execute).toHaveBeenCalledTimes(2);
      const updateSql = execute.mock.calls[1]?.[0] as string;
      expect(updateSql).toContain('update "appuser"');
      expect(updateSql).toContain('marketing_opt_out');
    });

    it('does not reveal account existence for a category token either', async () => {
      execute.mockResolvedValue(undefined);
      await expect(service.applyOptOut(service.generateCategoryToken(404, EmailCategory.WEEKLY_INSIGHTS))).resolves.toBeUndefined();
      expect(execute).toHaveBeenCalledOnce();
    });

    it('still routes a v1 legacy token through applyOptOut to the unchanged budget+weekly behavior', async () => {
      await service.applyOptOut(service.generateToken(42));
      expect(execute.mock.calls[1]?.[0]).toContain('"budget_alerts_enabled" = false, "weekly_insights_enabled" = false');
    });
  });

  describe('a new link reveals nothing when decoded', () => {
    const appuserKey = 987_654_321;

    it('decodes to neither the account, the kind of email nor the expiry', () => {
      for (const category of ALL_TOKEN_CATEGORIES) {
        const token = service.generateCategoryToken(appuserKey, category);
        const decoded = Buffer.from(token, 'base64url').toString('latin1');
        for (const revealing of [String(appuserKey), String(Math.floor(now.getTime() / 1000) + 2_592_000), `"${category}"`, '"sub"', '"cat"', '"exp"']) {
          expect(decoded).not.toContain(revealing);
          expect(token).not.toContain(revealing);
        }
      }
    });

    it('has one length whatever the account and the kind, and differs every time it is minted', () => {
      // The largest claims an email can carry: every kind, the largest account key, the 30-day
      // default (the longest any email uses). A kind whose name outgrows the fixed plaintext fails
      // here rather than at send time.
      const tokens = [
        service.generateCategoryToken(1, EmailCategory.GROWTH, 60),
        ...ALL_TOKEN_CATEGORIES.map((category) => service.generateCategoryToken(Number.MAX_SAFE_INTEGER, category)),
      ];
      expect(new Set(tokens.map((token) => token.length)).size).toBe(1);
      expect(service.generateCategoryToken(42, EmailCategory.GROWTH)).not.toBe(service.generateCategoryToken(42, EmailCategory.GROWTH));
    });

    it('is URL-safe as it is, one segment of base64url', () => {
      expect(service.generateCategoryToken(appuserKey, EmailCategory.GROWTH)).toMatch(/^[\w-]+$/u);
    });

    it('is refused when any character is changed, added or removed', () => {
      const token = service.generateCategoryToken(42, EmailCategory.BUDGET_ALERTS);
      const flip = (index: number) => `${token.slice(0, index)}${token[index] === 'A' ? 'B' : 'A'}${token.slice(index + 1)}`;
      for (const index of [0, 1, 20, token.length - 2, token.length - 1]) {
        expect(() => service.validateToken(flip(index))).toThrow(INVALID_EMAIL_OPT_OUT_TOKEN);
      }
      for (const altered of [`${token}A`, `${token}x`, `${token}AAAA`, token.slice(0, -1), token.slice(0, -4), token.slice(1), `${token}.sig`]) {
        expect(() => service.validateToken(altered)).toThrow(INVALID_EMAIL_OPT_OUT_TOKEN);
      }
    });

    it('is refused by a server with another secret', () => {
      const token = new EmailGlobalOptOutService({ now: () => now, secret: `${secret}-other` }).generateCategoryToken(42, EmailCategory.GROWTH);
      expect(() => service.validateToken(token)).toThrow(INVALID_EMAIL_OPT_OUT_TOKEN);
    });

    it('expires like any other link', () => {
      const token = service.generateCategoryToken(42, EmailCategory.GROWTH, 60);
      const later = new EmailGlobalOptOutService({ now: () => new Date(now.getTime() + 61_000), secret });
      expect(() => later.validateToken(token)).toThrow(INVALID_EMAIL_OPT_OUT_TOKEN);
    });
  });

  describe('a readable category link sent before tokens were sealed', () => {
    const exp = Math.floor(now.getTime() / 1000) + 60;

    it('still names and turns off its own kind until it expires', async () => {
      const token = signedCategoryToken({ cat: EmailCategory.GROWTH, exp, sub: 42, v: 2 });

      expect(service.validateToken(token)).toEqual({ cat: EmailCategory.GROWTH, exp, sub: 42, v: 2 });
      expect(service.describeToken(token)).toEqual({ categories: [EmailCategory.GROWTH], scope: 'categories' });
      await service.applyOptOut(token);
      expect(execute.mock.calls[1]?.[0]).toContain('"growth_emails_enabled"');

      const later = new EmailGlobalOptOutService({ now: () => new Date(now.getTime() + 61_000), secret });
      expect(() => later.validateToken(token)).toThrow(INVALID_EMAIL_OPT_OUT_TOKEN);
    });

    it('still turns off every optional email for the account-wide link', () => {
      expect(service.describeToken(signedCategoryToken({ cat: GLOBAL_EMAIL_OPT_OUT_CATEGORY, exp, sub: 42, v: 2 }))).toEqual({ scope: 'all' });
    });

    it('is refused when signed with another secret, or when it claims the sealed version', () => {
      expect(() => service.validateToken(signedCategoryToken({ cat: EmailCategory.GROWTH, exp, sub: 42, v: 2 }, `${secret}-other`))).toThrow(INVALID_EMAIL_OPT_OUT_TOKEN);
      expect(() => service.validateToken(signedCategoryToken({ cat: EmailCategory.GROWTH, exp, sub: 42, v: 3 }))).toThrow(INVALID_EMAIL_OPT_OUT_TOKEN);
    });
  });

  describe('describeToken: what a link turns off, read without changing anything', () => {
    it.each(Object.values(EmailCategory))('names the one kind a %s token turns off', (category) => {
      expect(service.describeToken(service.generateCategoryToken(42, category))).toEqual({ categories: [category], scope: 'categories' });
    });

    it('names both kinds an old v1 token turns off', () => {
      expect(service.describeToken(service.generateToken(42))).toEqual({ categories: [EmailCategory.BUDGET_ALERTS, EmailCategory.WEEKLY_INSIGHTS], scope: 'categories' });
    });

    it('says the account-wide token turns off every optional email', () => {
      expect(service.describeToken(service.generateCategoryToken(42, GLOBAL_EMAIL_OPT_OUT_CATEGORY))).toEqual({ scope: 'all' });
    });

    it('carries nothing about the person, and writes nothing', () => {
      const described = service.describeToken(service.generateCategoryToken(42, EmailCategory.BUDGET_ALERTS));
      expect(JSON.stringify(described)).not.toContain('42');
      expect(transactional).not.toHaveBeenCalled();
      expect(execute).not.toHaveBeenCalled();
    });

    it('rejects an expired token like an invalid one', () => {
      const expired = new EmailGlobalOptOutService({ now: () => new Date(now.getTime() - 120_000), secret }).generateCategoryToken(42, EmailCategory.BUDGET_ALERTS, 60);
      expect(() => service.describeToken(expired)).toThrow(INVALID_EMAIL_OPT_OUT_TOKEN);
      expect(() => service.describeToken('not.a-token')).toThrow(INVALID_EMAIL_OPT_OUT_TOKEN);
    });
  });

  it.each([
    ['an old v1 token', () => service.generateToken(42)],
    ['the account-wide token', () => service.generateCategoryToken(42, GLOBAL_EMAIL_OPT_OUT_CATEGORY)],
    ['a category token', () => service.generateCategoryToken(42, EmailCategory.MONTHLY_STORY)],
  ])('locks and writes inside the transaction for %s', async (_kind, token) => {
    await service.applyOptOut(token());

    expect(execute).toHaveBeenCalledTimes(2);
    for (const call of execute.mock.calls) expect(call[3]).toBe(TX_CONTEXT);
  });
});
