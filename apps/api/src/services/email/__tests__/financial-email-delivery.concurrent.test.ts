import { describe, expect, it, vi } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { SupportedLanguages } from '@entity/Appuser';
import { FinancialEmailReservationService } from '@service/email/financial-email-delivery.service';
import { FinancialEmailOrchestrationService } from '@service/email/financial-email-orchestration.service';
import { FinancialEmailRenderingService } from '@service/email/financial-email-rendering.service';

// Separate worker connections must contend on real Postgres; PGlite serialises every query.
describe.runIf(process.env['TEST_POSTGRES_URL'])('monthly story delivery across workers', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });

  it('sends one retry when workers retry the same refused monthly story together', async () => {
    const { appuser } = await seedHousehold(db.em());
    const send = vi.fn()
      .mockResolvedValueOnce({ retryable: true, type: 'rejected' })
      .mockResolvedValue({ providerMessageIds: ['monthly-message'], type: 'accepted' });
    const render = vi.fn().mockResolvedValue({ headers: {}, html: '<p>Monthly story</p>', subject: 'Monthly story', text: 'Monthly story' });
    const input = {
      appuserKey: appuser.appuserKey,
      deliverySupported: true,
      effectivelyEnabled: true,
      language: SupportedLanguages.EN,
      month: 10,
      recipient: appuser.emailAddress,
      render,
      year: 2026,
    };
    const worker = () => new FinancialEmailOrchestrationService(
      new FinancialEmailReservationService(db.em()), new FinancialEmailRenderingService(), send, () => false,
    );

    await expect(worker().deliverMonthlyStory(input)).resolves.toEqual({ result: 'retryable_failed' });
    const outcomes = await Promise.all(Array.from({ length: 4 }, () => worker().deliverMonthlyStory(input)));

    expect(outcomes.filter((outcome) => outcome.result === 'accepted')).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(render).toHaveBeenCalledTimes(1);
    await expect(worker().deliverMonthlyStory(input)).resolves.toMatchObject({ result: 'suppressed' });
    expect(send).toHaveBeenCalledTimes(2);
  });
});
