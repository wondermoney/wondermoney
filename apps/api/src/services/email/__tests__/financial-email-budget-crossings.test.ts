import { describe, expect, it } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { SupportedLanguages } from '@entity/Appuser';
import type { BudgetThresholdFact } from '@service/budget/aggregation-types';
import type { RenderedEmailInput, RenderedEmailOutcome } from '@service/email/email';
import { EmailGlobalOptOutService } from '@service/email/email-global-opt-out.service';
import { budgetCrossingKey, budgetEnvelopeKey, FinancialEmailReservationService } from '@service/email/financial-email-delivery.service';
import { FinancialEmailOrchestrationService } from '@service/email/financial-email-orchestration.service';
import { FinancialEmailRenderingService } from '@service/email/financial-email-rendering.service';

const CATEGORIES = { Fuel: 3, Groceries: 1, Restaurants: 2 } as const;
type Category = keyof typeof CATEGORIES;
type Fact = BudgetThresholdFact & { tenantKey: number };

const ACCEPTED: RenderedEmailOutcome = { providerMessageIds: ['message'], type: 'accepted' };
const PROVIDER_DOWN: RenderedEmailOutcome = { errorCode: 'smtp_451', retryable: true, type: 'rejected' };
const REFUSED: RenderedEmailOutcome = { errorCode: 'smtp_554', retryable: false, type: 'rejected' };
const TIMED_OUT: RenderedEmailOutcome = { type: 'unknown' };

describe('budget emails, one threshold crossing at a time', () => {
  const db = useTestDatabase();

  /** One person, a fake provider that answers from `outcomes` (then accepts), and what it was handed. */
  const person = async (...outcomes: RenderedEmailOutcome[]) => {
    const { appuser, tenant } = await seedHousehold(db.em());
    const emails: Category[][] = [];
    const provider = (email: RenderedEmailInput) => {
      emails.push((Object.keys(CATEGORIES) as Category[]).filter((name) => email.text.includes(name)));
      return Promise.resolve(outcomes.shift() ?? ACCEPTED);
    };
    const reservations = new FinancialEmailReservationService(db.em());
    const rendering = new FinancialEmailRenderingService({ optOutService: new EmailGlobalOptOutService({ secret: 'budget-crossing-test-secret-at-least-32-characters' }) });
    const service = new FinancialEmailOrchestrationService(reservations, rendering, provider, () => false);
    const fact = (categoryName: Category, spent: number): Fact => {
      const over = spent >= 100;
      const key = CATEGORIES[categoryName];
      return {
        actualPercentage: spent.toFixed(2), amountBudgeted: '100.00', amountSpent: spent.toFixed(2), budgetKey: 1, budgetName: 'Home', budgetTemplateCategoryKey: key, categoryKey: key, categoryName,
        claimThresholds: over ? [80, 100] : [80], currencyCode: 'EUR', month: 12, parentCategoryName: null, remainingOrOverAmount: Math.abs(100 - spent).toFixed(2), state: over ? 'over' : 'near', tenantKey: tenant.tenantKey, threshold: over ? 100 : 80, year: 2026,
      };
    };
    const crossings = (facts: Fact[]) => facts.flatMap((entry) => entry.claimThresholds.map((threshold) => ({ ...entry, threshold })));
    return {
      appuserKey: appuser.appuserKey,
      crossings,
      emails,
      fact,
      reservations,
      run: (localDate: string, facts: Fact[]) => service.deliverBudget({ appuserKey: appuser.appuserKey, deliverySupported: true, effectivelyEnabled: true, facts, language: SupportedLanguages.EN, localDate, recipient: 'person@example.test' }),
    };
  };

  const goStale = (appuserKey: number) => db.em().getConnection().execute('update "sent_email" set "updated_at" = now() - interval \'31 minutes\' where "appuser_appuser_key" = ?', [appuserKey]);

  it.each([
    ['timed out', TIMED_OUT, 'unknown'],
    ['was refused for good', REFUSED, 'permanent_failed'],
  ])('sends every other crossing after an email that %s, and never that one again', async (_label, outcome, result) => {
    const { appuserKey, crossings, emails, fact, reservations, run } = await person(outcome);
    await expect(run('2026-12-03', [fact('Groceries', 85)])).resolves.toEqual({ result });

    const nextDay = [fact('Groceries', 85), fact('Restaurants', 110)];
    await expect(reservations.inspectBudgetClaims(appuserKey, crossings(nextDay))).resolves.toMatchObject({ reason: 'new_claims' });
    await expect(run('2026-12-04', nextDay)).resolves.toEqual({ result: 'accepted' });
    await expect(run('2026-12-05', nextDay)).resolves.toEqual({ reason: 'no_new_claims', result: 'suppressed' });
    // The same category's next threshold is another crossing.
    await expect(run('2026-12-20', [fact('Groceries', 110), fact('Restaurants', 110), fact('Fuel', 80)])).resolves.toEqual({ result: 'accepted' });

    expect(emails).toEqual([['Groceries'], ['Restaurants'], ['Fuel', 'Groceries']]);
  });

  it('settles both thresholds of a category that passed them in one unclear email', async () => {
    const { emails, fact, run } = await person(TIMED_OUT);
    await run('2026-12-03', [fact('Groceries', 110)]);
    await run('2026-12-04', [fact('Groceries', 120), fact('Fuel', 85)]);
    await run('2026-12-05', [fact('Groceries', 90), fact('Fuel', 85)]);
    expect(emails).toEqual([['Groceries'], ['Fuel']]);
  });

  it('leaves out a crossing whose worker stopped after it started the send', async () => {
    const { appuserKey, crossings, emails, fact, reservations, run } = await person();
    const facts = [fact('Groceries', 85)];
    await reservations.reserveBudget({ appuserKey, crossings: crossings(facts), localDate: '2026-12-03', snapshot: {} });
    await expect(reservations.recordProviderStart(appuserKey, budgetEnvelopeKey('2026-12-03'))).resolves.toBe(true);
    await goStale(appuserKey);

    await run('2026-12-04', [...facts, fact('Fuel', 85)]);
    expect(emails).toEqual([['Fuel']]);
  });

  it('does not repeat an over-budget email when an older claim on 80% falls free', async () => {
    const { appuserKey, crossings, emails, fact, reservations, run } = await person();
    // A worker reserved the 80% email and stopped before sending it; the category then passed 100%.
    await reservations.reserveBudget({ appuserKey, crossings: crossings([fact('Groceries', 85)]), localDate: '2026-12-03', snapshot: {} });
    const over = [fact('Groceries', 110)];
    await expect(run('2026-12-04', over)).resolves.toEqual({ result: 'accepted' });
    await goStale(appuserKey);

    await expect(reservations.inspectBudgetClaims(appuserKey, crossings(over))).resolves.toEqual({ newCrossingKeys: [], reason: 'no_new_claims' });
    await expect(run('2026-12-05', over)).resolves.toEqual({ reason: 'no_new_claims', result: 'suppressed' });
    expect(emails).toEqual([['Groceries']]);
  });

  it('retries an email the provider surely did not take, and sends it once', async () => {
    const { emails, fact, run } = await person(PROVIDER_DOWN);
    const facts = [fact('Groceries', 85)];
    await expect(run('2026-12-03', facts)).resolves.toEqual({ result: 'retryable_failed' });
    await expect(run('2026-12-03', facts)).resolves.toEqual({ result: 'accepted' });
    await run('2026-12-03', facts);
    await run('2026-12-04', facts);
    expect(emails).toEqual([['Groceries'], ['Groceries']]);
  });

  it('drops a crossing that used up its attempts from the retry, and sends the rest of the email', async () => {
    const { appuserKey, emails, fact, run } = await person(PROVIDER_DOWN, PROVIDER_DOWN, PROVIDER_DOWN);
    const groceries = fact('Groceries', 85);
    const both = [groceries, fact('Fuel', 85)];
    await run('2026-12-03', [groceries]);
    await run('2026-12-04', both);
    await run('2026-12-04', both);
    await expect(run('2026-12-04', both)).resolves.toEqual({ result: 'accepted' });
    await expect(run('2026-12-05', both)).resolves.toEqual({ reason: 'no_new_claims', result: 'suppressed' });

    expect(emails).toEqual([['Groceries'], ['Fuel', 'Groceries'], ['Fuel', 'Groceries'], ['Fuel']]);
    // The dropped crossing is not recorded as sent.
    const [row] = await db.em().getConnection().execute<{ status: string }[]>('select "status" from "sent_email" where "appuser_appuser_key" = ? and "email_type" = ?', [appuserKey, budgetCrossingKey(groceries)]);
    expect(row?.status).toBe('failed');
  });

  it("keeps one household's unclear email out of another's", async () => {
    const first = await person(TIMED_OUT);
    const second = await person();
    await first.run('2026-12-03', [first.fact('Groceries', 85)]);
    await expect(second.run('2026-12-03', [second.fact('Groceries', 85)])).resolves.toEqual({ result: 'accepted' });
    await expect(first.run('2026-12-04', [first.fact('Groceries', 85)])).resolves.toEqual({ reason: 'no_new_claims', result: 'suppressed' });
    expect([first.emails, second.emails]).toEqual([[['Groceries']], [['Groceries']]]);
  });
});
