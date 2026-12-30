import { DI } from '@app/app';
import type { Tenant } from '@entity/Tenant';
import type { TransactionMerchant } from '@entity/TransactionMerchant';
import { BadRequestError, NotFoundError } from '@utils/errors';

import { findOrCreateHouseholdMerchant } from './household-merchant';
import { findListedMerchant } from './merchant-visibility';

export interface ResolveTransactionMerchantInput {
  tenant: Tenant;
  transactionMerchantId?: null | number;
  transactionMerchantName?: null | string;
  /** The member entering the transaction. */
  viewerAppuserKey: number;
}

class TransactionMerchantService {
  /**
   * The merchant of a transaction entered by hand: the household's merchant chosen by key, or the
   * household's live merchant of the typed name (case, accents and spacing aside), created when it
   * has none, as bank sync and imports name theirs (`findOrCreateHouseholdMerchant`). Never a
   * merchant of another household; a key the merchant list leaves out for the member is not found.
   */
  async resolveMerchant(input: ResolveTransactionMerchantInput): Promise<TransactionMerchant> {
    if (input.transactionMerchantId != null) {
      const merchant = await findListedMerchant(input.tenant.tenantKey, input.viewerAppuserKey, input.transactionMerchantId);
      if (!merchant) throw new NotFoundError('TransactionMerchant not found');
      return merchant;
    }

    if (!input.transactionMerchantName) throw new BadRequestError('Either transactionMerchantId or transactionMerchantName must be provided');
    const merchant = await findOrCreateHouseholdMerchant(DI.em, input.tenant.tenantKey, input.transactionMerchantName);
    // Spaces and combining marks only: nothing to name a merchant by.
    if (!merchant) throw new BadRequestError('transactionMerchantName has no letters, digits or symbols, only spaces and accents');
    return merchant;
  }
}

export const transactionMerchantService = new TransactionMerchantService();
