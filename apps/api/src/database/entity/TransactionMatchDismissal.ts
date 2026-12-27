import type { Rel } from '@mikro-orm/core';
import { Entity, Filter, Index, ManyToOne, PrimaryKey, Unique } from '@mikro-orm/decorators/legacy';

import { TENANT_FILTER, tenantScopedCond } from '../filters/tenant-filter';

import { Appuser } from './Appuser';
import { Base } from './BaseEntity';
import { Tenant } from './Tenant';
import { Transaction } from './Transaction';

/**
 * A person said that a transaction entered by hand and one the bank sent are two payments ("Keep
 * both"), so the pair is never suggested as a match again (`services/transaction/match-suggestion.service.ts`).
 */
@Entity({ tableName: 'transaction_match_dismissal' })
@Filter({ args: false, cond: tenantScopedCond, default: true, name: TENANT_FILTER })
@Index({ name: 'transaction_match_dismissal_bank_transaction_key_index', properties: ['bankTransactionKey'] })
@Index({ name: 'transaction_match_dismissal_tenant_key_index', properties: ['tenantKey'] })
@Unique({ name: 'transaction_match_dismissal_pair_unique', properties: ['enteredTransactionKey', 'bankTransactionKey'] })
export class TransactionMatchDismissal extends Base {
  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => Transaction, fieldName: 'bank_transaction_key' })
  bankTransactionKey!: Rel<Transaction>;

  /** The member who kept both; null once that user is gone. */
  @ManyToOne({ cascade: [], deleteRule: 'set null', entity: () => Appuser, fieldName: 'dismissed_by_appuser_key', nullable: true })
  dismissedByAppuserKey?: null | Rel<Appuser>;

  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => Transaction, fieldName: 'entered_transaction_key' })
  enteredTransactionKey!: Rel<Transaction>;

  @ManyToOne({ cascade: [], entity: () => Tenant, fieldName: 'tenant_key' })
  tenantKey!: Rel<Tenant>;

  @PrimaryKey()
  transactionMatchDismissalKey!: number;
}
