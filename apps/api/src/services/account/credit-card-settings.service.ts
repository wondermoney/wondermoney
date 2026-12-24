import type { EntityManager } from '@mikro-orm/postgresql';

import { AccountType } from '@entity/AccountType';
import { CreditCardDetail } from '@entity/CreditCardDetail';
import { rescheduleOpenInstallments } from '@service/installment/installment-plan.service';
import { lockAccounts } from '@service/transaction/transaction-lock';

import type { CreditCardCycle } from './credit-card-cycle';
import { findTenantCardAccount } from './credit-card-statement.service';

export interface CreditCardSettingsInput extends CreditCardCycle {
  accountKey: number;
  creditLimit: null | number;
  minimumPaymentPercent: null | number;
  tenantKey: number;
  today: Date;
}

/**
 * Mark the account as a credit card and store its settings, in one transaction holding the
 * account's row lock. A new closing or due day also dates the card's open installments again, so the
 * plans, the forecast and Home agree on every statement still to come. Saving the same cycle leaves
 * them as they are.
 */
export async function saveCreditCardSettings(em: EntityManager, input: CreditCardSettingsInput): Promise<CreditCardDetail> {
  const { accountKey, creditLimit, minimumPaymentPercent, paymentDueDay, statementCloseDay, tenantKey, today } = input;
  return em.transactional(async (tx) => {
    await lockAccounts(tx, tenantKey, [accountKey]);
    const account = await findTenantCardAccount(tx, accountKey, tenantKey);
    const stored = await tx.findOne(CreditCardDetail, { accountKey: { accountKey }, deletedAt: undefined }, { refresh: true });
    const cycleChanged = stored?.statementCloseDay !== statementCloseDay || stored.paymentDueDay !== paymentDueDay;

    const detail = stored ?? tx.create(CreditCardDetail, { accountKey: account, paymentDueDay, statementCloseDay, tenantKey: account.tenantKey }, { partial: true });
    Object.assign(detail, { creditLimit, minimumPaymentPercent, paymentDueDay, statementCloseDay });

    // Setting the cycle is what makes the account a credit card; the type drives the client's glyph
    // and the account lists. A missing seeded type is not worth failing the save over.
    const creditCardType = await tx.findOne(AccountType, { description: 'CREDIT_CARD' });
    if (creditCardType) account.accountTypeKey = creditCardType;
    await tx.persist(detail).flush();

    if (cycleChanged) await rescheduleOpenInstallments(tx, { accountKey, cycle: { paymentDueDay, statementCloseDay }, tenantKey, today });
    return detail;
  });
}
