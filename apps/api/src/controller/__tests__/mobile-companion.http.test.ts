import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addPartner, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { type Appuser, AppuserAccountType } from '@entity/Appuser';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { MobilePairing } from '@entity/MobilePairing';
import { PushDevice, PushDevicePlatform } from '@entity/PushDevice';
import userRoutes from '@route/user';
import { recordUserActive } from '@service/analytics/service-events.service';
import { createPairingCode, hashPairingCode } from '@service/auth/mobile-pairing.service';

describe('the mobile companion on web Home', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/user', userRoutes);
  const yesterday = new Date(Date.now() - 86_400_000);
  beforeEach(() => { vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'live'); });
  afterEach(() => { vi.unstubAllEnvs(); });

  async function companion(user: Appuser) {
    const response = await http.as(user).get('/v1/user/me/mobile-companion');
    expect(response.status).toBe(200);
    return response.body as unknown;
  }

  it('requires two web days, ignoring repeated visits, API activity and other people', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const partner = await addPartner(em, home);
    await addTransaction(em, home, { amount: 1, date: yesterday, status: 'BOOKED' });
    await recordUserActive(em, partner, 'web', yesterday);
    await recordUserActive(em, partner, 'mobile');
    await recordUserActive(em, home.appuser, 'api', yesterday);
    expect(await companion(home.appuser)).toEqual({ eligible: false });
    expect(await companion(home.appuser)).toEqual({ eligible: false });
    await recordUserActive(em, home.appuser, 'web', yesterday);
    expect(await companion(home.appuser)).toEqual({ eligible: true });
    await recordUserActive(em, home.appuser, 'mobile');
    expect(await companion(home.appuser)).toEqual({ eligible: false });
  });

  it('requires a booked transaction of their own or activity in their own portfolio', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const partner = await addPartner(em, home);
    for (const user of [home.appuser, partner]) await recordUserActive(em, user, 'web', yesterday);
    await addTransaction(em, home, { amount: 1, date: yesterday, status: 'PENDING' });
    const { portfolio } = await seedPortfolio(em, home);
    expect(await companion(home.appuser)).toEqual({ eligible: false });
    em.create(FinancialTransaction, {
      internalTransactionId: 'trade', portfolioKey: portfolio, quantity: 1, settlementAmount: 1,
      settlementCurrencyKey: home.currency, settlementUnitAmount: 1, tenantKey: home.tenant,
    }, { partial: true });
    await em.flush();
    expect(await companion(home.appuser)).toEqual({ eligible: true });
    await addTransaction(em, home, { amount: 1, date: yesterday, status: 'BOOKED' });
    expect(await companion(partner)).toEqual({ eligible: false });
  });

  it('keeps an unused QR code eligible and hides on pairing or push registration', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const user = home.appuser;
    await recordUserActive(em, user, 'web', yesterday);
    await addTransaction(em, home, { amount: 1, date: yesterday, status: 'BOOKED' });
    const { code } = await createPairingCode({ appuser: user, serverUrl: 'https://api.example.test' }, { em });
    expect(await companion(user)).toEqual({ eligible: true });
    await em.nativeUpdate(MobilePairing, { codeHash: hashPairingCode(code) }, { claimedAt: new Date(), sessionId: 'paired' });
    expect(await companion(user)).toEqual({ eligible: false });
    await em.nativeDelete(MobilePairing, { appuserKey: user });
    em.create(PushDevice, { appuserKey: user, platform: PushDevicePlatform.IOS, token: 'test-device' }, { partial: true });
    await em.flush();
    expect(await companion(user)).toEqual({ eligible: false });
  });

  it('does not use past activity for demo accounts or after an analytics objection', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const user = home.appuser;
    await recordUserActive(em, user, 'web', yesterday);
    await addTransaction(em, home, { amount: 1, date: yesterday, status: 'BOOKED' });
    expect(await companion(user)).toEqual({ eligible: true });
    vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'off');
    expect(await companion(user)).toEqual({ eligible: false });
    vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'live');
    user.analyticsObjectedAt = new Date();
    await em.flush();
    expect(await companion(user)).toEqual({ eligible: false });
    user.analyticsObjectedAt = null;
    user.accountType = AppuserAccountType.DEMO;
    await em.flush();
    expect(await companion(user)).toEqual({ eligible: false });
  });
});
