import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addPartner, addShare, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Account } from '@entity/Account';
import { CreditCardDetail } from '@entity/CreditCardDetail';
import accountRoutes from '@route/account';

/*
 * Home's credit cards follow the accounts: a member reads the shared cards and the private ones
 * shared with them, never the other member's private card, and another household's cards do not
 * exist for them. A household with no card the viewer sees answers an empty list, so Home renders
 * no section.
 */
describe('Home credit cards over HTTP', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);

  async function household() {
    const em = db.em();
    const owner = await seedHousehold(em);
    const partner = await addPartner(em, owner);
    const asCard = (account: Account) => em.create(CreditCardDetail, { accountKey: account, paymentDueDay: 10, statementCloseDay: 25, tenantKey: owner.tenant }, { partial: true });
    const sharedCard = await addAccount(em, owner, { name: 'Shared card' });
    const privateCard = await addAccount(em, owner, { isPrivate: true, name: 'Owner private card' });
    asCard(sharedCard);
    asCard(privateCard);
    await em.flush();
    await addTransaction(em, owner, { account: privateCard, amount: -75.5, date: new Date(), status: 'BOOKED' });
    const neighbour = await seedHousehold(em);
    return { neighbour, owner, partner, privateCard, sharedCard };
  }

  const names = (body: { creditCards: { accountName: string }[] }) => body.creditCards.map((card) => card.accountName);

  it('shows the partner the shared card but not the owner’s private one', async () => {
    const { owner, partner } = await household();

    const forPartner = await http.as(partner).get('/v1/account/credit-cards');
    const forOwner = await http.as(owner.appuser).get('/v1/account/credit-cards');

    expect(forPartner.status).toBe(200);
    expect(names(forPartner.body)).toEqual(['Shared card']);
    expect(forPartner.text).not.toContain('75.5');
    expect(names(forOwner.body)).toEqual(['Owner private card', 'Shared card']);
    expect(forOwner.body.creditCards[0].openStatement.charges).toBe(75.5);
  });

  it('shows a private card once it is shared with the member', async () => {
    const { owner, partner, privateCard } = await household();
    await addShare(db.em(), owner, privateCard, partner, 'read');

    const response = await http.as(partner).get('/v1/account/credit-cards');

    expect(names(response.body)).toEqual(['Owner private card', 'Shared card']);
  });

  it('answers another household an empty list', async () => {
    const { neighbour } = await household();

    const response = await http.as(neighbour.appuser).get('/v1/account/credit-cards');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ creditCards: [] });
  });

  it('narrows to a member and refuses a member value that is not one', async () => {
    const { owner, partner } = await household();

    const partnersCards = await http.as(owner.appuser).get(`/v1/account/credit-cards?member=${partner.appuserKey}`);
    const ownersCards = await http.as(owner.appuser).get(`/v1/account/credit-cards?member=${owner.appuser.appuserKey}`);
    const invalid = await http.as(owner.appuser).get('/v1/account/credit-cards?member=everyone');

    expect(names(partnersCards.body)).toEqual([]);
    expect(names(ownersCards.body)).toEqual(['Owner private card', 'Shared card']);
    expect(invalid.status).toBe(400);
  });
});
