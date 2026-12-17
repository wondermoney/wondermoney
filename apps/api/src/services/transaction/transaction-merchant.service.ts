import { DI } from '@app/app';
import type { Tenant } from '@entity/Tenant';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { BadRequestError, NotFoundError } from '@utils/errors';

import { findOrCreateHouseholdMerchant } from './household-merchant';

export interface ResolveTransactionMerchantInput {
  tenant: Tenant;
  transactionMerchantId?: null | number;
  transactionMerchantName?: null | string;
}

class TransactionMerchantService {
  /**
   * The merchant of a transaction entered by hand: the household's merchant chosen by key, or the
   * household's live merchant of the typed name (case, accents and spacing aside), created when it
   * has none, as bank sync and imports name theirs (`findOrCreateHouseholdMerchant`). Never a
   * merchant of another household.
   */
  async resolveMerchant(input: ResolveTransactionMerchantInput): Promise<TransactionMerchant> {
    if (input.transactionMerchantId != null) {
      const merchant = await DI.em.findOne(TransactionMerchant, {
        deletedAt: undefined,
        tenantKey: input.tenant,
        transactionMerchantKey: input.transactionMerchantId,
      });

      if (!merchant) throw new NotFoundError('TransactionMerchant not found');
      return merchant;
    }

    const merchant = input.transactionMerchantName ? await findOrCreateHouseholdMerchant(DI.em, input.tenant.tenantKey, input.transactionMerchantName) : null;
    if (!merchant) throw new BadRequestError('Either transactionMerchantId or transactionMerchantName must be provided');
    return merchant;
  }
}

export const transactionMerchantService = new TransactionMerchantService();
