import { describe, expect, it } from 'vitest';

import { currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { setTenantContext } from '@app/database/filters/tenant-filter';
import { AssistantAuditEventType, AssistantAuditLog } from '@entity/AssistantAuditLog';
import { ExchangeRateOverride } from '@entity/ExchangeRateOverride';
import { loadRateTable, rateScope } from '@service/currency/exchange-rate';

import { AssistantAuditService } from '../assistant-audit.service';

describe('concurrent assistant audit and exchange-rate lookup', () => {
  const db = useTestDatabase();

  it('reads the household rate while an audit write finishes committing', async () => {
    const seed = db.em();
    const { appuser, currency, tenant } = await seedHousehold(seed);
    const usd = await currencyFor(seed, 'USD');
    const date = new Date('2026-03-02T00:00:00Z');
    seed.create(ExchangeRateOverride, { date, fromCurrency: usd, rate: 0.95, tenantKey: tenant, toCurrency: currency }, { partial: true });
    await seed.flush();

    const em = db.orm.em.fork({ cloneEventManager: true });
    const appuserKey = appuser.appuserKey;
    const tenantKey = tenant.tenantKey;
    setTenantContext(em, { appuserKey, tenantKey });
    const committed = Promise.withResolvers<boolean>();
    const finishFlush = Promise.withResolvers<void>();
    em.getEventManager().registerSubscriber({
      async afterTransactionCommit() {
        // Hold the flush open after the driver commits, before MikroORM clears its transaction.
        committed.resolve(true);
        await finishFlush.promise;
      },
    });

    const audit = AssistantAuditService.log(em, {
      appuserKey,
      conversationId: 'concurrent-tools',
      eventType: AssistantAuditEventType.TOOL_CALLED,
      tenantKey,
      toolName: 'get_cashflow_summary',
    });

    try {
      expect(await Promise.race([committed.promise, audit.then(() => false)])).toBe(true);
      const rates = await loadRateTable(em, [{ from: 'USD', to: 'EUR' }], { from: date, to: date }, rateScope(tenantKey));
      expect(rates.resolve('USD', 'EUR', date)).toMatchObject({ rate: 0.95, source: 'override' });
    } finally {
      finishFlush.resolve();
      await audit;
    }

    const saved = await db.em().findOneOrFail(AssistantAuditLog, {
      appuserKey: { appuserKey },
      conversationId: 'concurrent-tools',
      tenantKey: { tenantKey },
    });
    expect(saved).toMatchObject({ eventType: AssistantAuditEventType.TOOL_CALLED, toolName: 'get_cashflow_summary' });
  });
});
