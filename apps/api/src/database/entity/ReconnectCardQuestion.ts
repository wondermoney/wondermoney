import type { Rel } from '@mikro-orm/core';
import { Entity, Filter, Index, ManyToOne, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy';

import { ownerScopedCond, TENANT_FILTER } from '../filters/tenant-filter';

import { Appuser } from './Appuser';
import { Base } from './BaseEntity';
import { EnableBankingConnection } from './EnableBankingConnection';
import type { HeldSessionAccount } from './ExistingAccountOffer';
import { Tenant } from './Tenant';

/** An account a card may be, and the connection it was on when the question was asked. */
export interface ReconnectCardLookAlike {
  accountKey: number;
  connectionKey: number;
}

/**
 * A bank account without an IBAN (a card) that a Reconnect could not match confidently to an account
 * of the connection it renews, while that connection holds look-alikes: accounts of the same kind and
 * currency, without an IBAN, that no other account of the link took, whatever their names. Adding it
 * would store the card's whole history a second time if it is one of them, so the link holds it back
 * and asks the person: "Is this the same card as …?" They answer the same card (the chosen account is
 * re-keyed onto the new connection, as a Reconnect does) or a different one (it is added as a new
 * account), or dismiss it once none of the look-alikes is left. Either answer stores the bank's
 * identification hash when the bank sends one, so the next Reconnect recognises the card.
 *
 * Written by the consent callback (`createInitialEnableBankingAccounts`) and answered by the person
 * who made the link (`reconnect-card-question.service.ts`); deleted outright once answered, and with
 * the connection. Owner-scoped: only that person sees it. The look-alikes are their own accounts.
 */
@Entity({ tableName: 'reconnect_card_question' })
@Filter({ args: false, cond: ownerScopedCond, default: true, name: TENANT_FILTER })
@Unique({ name: 'reconnect_card_question_connection_account_id_uindex', properties: ['enableBankingConnectionKey', 'accountId'] })
export class ReconnectCardQuestion extends Base {
  /** The bank's `uid` for the session account, unique within the connection. */
  @Property({ length: 255 })
  accountId!: string;

  /** The person who made the link, the only one who sees and answers the question. */
  @Index({ name: 'reconnect_card_question_appuser_key_idx' })
  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => Appuser, fieldName: 'appuser_key' })
  appuserKey!: Rel<Appuser>;

  /** The new connection, made by the Reconnect, that the card would be added to. */
  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => EnableBankingConnection, fieldName: 'enable_banking_connection_key' })
  enableBankingConnectionKey!: Rel<EnableBankingConnection>;

  /**
   * The person's accounts the card may be, each with the connection it was on when the link asked.
   * One is offered only while it is still open and still on that connection: one a Reconnect or an
   * earlier answer moved is taken. A later Reconnect of this question's connection asks again with
   * them, so an unanswered question is carried over, never dropped into a second account.
   */
  @Property({ columnType: 'jsonb', type: 'json' })
  lookAlikes!: ReconnectCardLookAlike[];

  @PrimaryKey()
  reconnectCardQuestionKey!: number;

  @Property({ columnType: 'jsonb', type: 'json' })
  sessionAccount!: HeldSessionAccount;

  @ManyToOne({ cascade: [], entity: () => Tenant, fieldName: 'tenant_key' })
  tenantKey!: Rel<Tenant>;
}
