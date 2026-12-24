import { RequestContext } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

import { addAccount, addPartner, addShare, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import type { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { SupportedLanguages } from '@entity/Appuser';
import { RecurringOccurrence } from '@entity/RecurringOccurrence';
import { RecurringSeries } from '@entity/RecurringSeries';
import type { MonthlyStoryAggregationResult, MonthlyStoryFacts } from '@service/budget/aggregation-types';
import { RecurringSeriesStatus } from '@service/recurring/recurring-types';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { FinancialEmailUserWorkerService } from '../financial-email-user-worker.service';

type Dep<K extends keyof WorkerDeps> = NonNullable<WorkerDeps[K]>;
type WorkerDeps = NonNullable<ConstructorParameters<typeof FinancialEmailUserWorkerService>[0]>;

const JULY = { end: new Date('2026-08-01T00:00:00Z'), start: new Date('2026-07-01T00:00:00Z') };
const MID_JULY = new Date('2026-07-15T12:00:00Z');
const SCHEDULED_FOR = '2026-08-01T09:00:00Z';

/*
 * The monthly story is built in the worker, where no request has armed the tenant filter. Every
 * figure in one member's story must still be one that member can see through the API: another
 * member's private account, unless shared with them, adds nothing to their recurring changes or
 * to their net worth.
 */
describe('the monthly story, as the member who receives it sees the household', () => {
  const db = useTestDatabase();

  /** Before both closes the story compares. */
  const SPRING = new Date('2026-04-01T00:00:00Z');

  /** An account holding `balance` since spring, so both closes of the story's net worth count it. */
  async function holding(em: EntityManager, account: Account, balance: number) {
    await em.getConnection().execute(
      'update "account" set "created_at" = ?, "balance" = ?, "appuser_currency_balance" = ?, "opening_balance" = ?, "opening_balance_date" = ? where "account_key" = ?',
      [SPRING, balance, balance, balance, SPRING, account.accountKey],
    );
  }

  async function newSeries(em: EntityManager, household: Household, displayName: string, account: Account) {
    const series = em.create(RecurringSeries, { accountKey: account, displayName, firstSeenAt: MID_JULY, normalizedMerchantKey: displayName.toLowerCase(), status: RecurringSeriesStatus.confirmed, tenantKey: household.tenant }, { partial: true });
    em.create(RecurringOccurrence, { amount: 12.5, occurrenceDate: MID_JULY, recurringSeriesKey: series }, { partial: true });
    await em.flush();
  }

  /*
   * The household owner keeps a private account to themselves (5000) and shares another with the
   * partner (300); the shared current account holds 1000 and the partner's own private one 200.
   */
  async function household() {
    const em = db.em();
    const seeded = await seedHousehold(em);
    const partner = await addPartner(em, seeded);
    const ownerPrivate = await addAccount(em, seeded, { isPrivate: true, name: 'Owner private' });
    const ownerShared = await addAccount(em, seeded, { isPrivate: true, name: 'Owner private, shared' });
    await addShare(em, seeded, ownerShared, partner);
    const partnerPrivate = await addAccount(em, seeded, { isPrivate: true, name: 'Partner private', owner: partner });
    await holding(em, seeded.account, 1000);
    await holding(em, ownerPrivate, 5000);
    await holding(em, ownerShared, 300);
    await holding(em, partnerPrivate, 200);
    await newSeries(em, seeded, 'Household stream', seeded.account);
    await newSeries(em, seeded, 'Owner private stream', ownerPrivate);
    await newSeries(em, seeded, 'Shared private stream', ownerShared);
    await newSeries(em, seeded, 'Partner private stream', partnerPrivate);
    return { partner, seeded };
  }

  const facts: MonthlyStoryFacts = {
    budgetPressure: null,
    categoryDeltas: [],
    incomeBaseline: '1000',
    incomeSubject: '1000',
    recurringChanges: [],
    savingsRateBaseline: null,
    savingsRateSubject: null,
    spendingBaseline: '500',
    spendingSubject: '500',
  };

  /** Runs one member's monthly story job the way the worker does, and returns what its text was built from. */
  async function storyFor(recipient: Appuser, household: Household) {
    const tenantKey = household.tenant.tenantKey;
    const aggregation = { aggregateMonthlyStory: vi.fn().mockResolvedValue({ appuserKey: recipient.appuserKey, diagnostics: {} as MonthlyStoryAggregationResult['diagnostics'], facts, period: { day: JULY, localDate: '2026-08-01', month: 7, monthRange: JULY, scheduledFor: new Date(SCHEDULED_FOR), year: 2026 }, status: 'ok', tenantKey } satisfies MonthlyStoryAggregationResult) };
    const narrative = { generate: vi.fn().mockResolvedValue({ sentences: ['A month.'], source: 'skeleton' }) };
    const rendering = { renderMonthlyStory: vi.fn().mockResolvedValue({ headers: {}, html: '<html/>', subject: 'Your July story', text: 'text' }) };
    const orchestration = { deliverMonthlyStory: vi.fn().mockImplementation(async (input: { render: () => Promise<unknown> }) => { await input.render(); return { result: 'accepted' }; }) };
    const preferences = { getFreshWorkerEligibility: vi.fn().mockResolvedValue({ currencyCode: 'EUR', deliverySupported: true, effectiveEnabled: true, emailAddress: 'member@example.test', firstName: 'Member', language: SupportedLanguages.EN }) };

    // As `runInRequestContext` in `jobs/worker.ts`: the global EntityManager, a request context, no tenant context.
    DI.em = db.orm.em;
    const outcome = await RequestContext.create(DI.em, () => new FinancialEmailUserWorkerService({
      aggregation: aggregation as unknown as Dep<'aggregation'>,
      householdsWithActivity: vi.fn().mockResolvedValue([tenantKey]),
      narrative: narrative as unknown as Dep<'narrative'>,
      now: () => new Date(SCHEDULED_FOR),
      orchestration: orchestration as unknown as Dep<'orchestration'>,
      preferences: preferences as unknown as Dep<'preferences'>,
      rendering: rendering as unknown as Dep<'rendering'>,
    }).process({ appuserKey: recipient.appuserKey, scheduledFor: SCHEDULED_FOR, stream: 'monthlyStory' }));

    expect(outcome).toMatchObject({ result: 'accepted' });
    const [storyFacts, netWorth] = narrative.generate.mock.calls[0] as [MonthlyStoryFacts, null | { baseline: string; subject: string }];
    const [rendered] = rendering.renderMonthlyStory.mock.calls[0] as [{ facts: MonthlyStoryFacts; netWorth: null | { subject: string } }];
    return { netWorth, recurring: storyFacts.recurringChanges.map((change) => change.displayName).sort(), rendered };
  }

  it('leaves another member\'s unshared private account out of the recurring changes and the net worth', async () => {
    const { partner, seeded } = await household();

    const story = await storyFor(partner, seeded);

    expect(story.recurring).toEqual(['Household stream', 'Partner private stream', 'Shared private stream']);
    // 1000 shared + 300 shared with them + 200 their own; never the owner's private 5000.
    expect(story.netWorth).toEqual({ baseline: '1500', subject: '1500' });
    expect(story.rendered.netWorth).toMatchObject({ subject: '1500' });
    expect(story.rendered.facts.recurringChanges.map((change) => change.displayName)).not.toContain('Owner private stream');
  });

  it('still counts the recipient\'s own private accounts', async () => {
    const { seeded } = await household();

    const story = await storyFor(seeded.appuser, seeded);

    expect(story.recurring).toEqual(['Household stream', 'Owner private stream', 'Shared private stream']);
    // 1000 shared + 5000 + 300 of their own; never the partner's private 200.
    expect(story.netWorth).toEqual({ baseline: '6300', subject: '6300' });
  });
});
