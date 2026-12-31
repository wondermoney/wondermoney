import { Collection } from '@mikro-orm/core';
import type { Rel } from '@mikro-orm/core';
import { Entity, Enum, Index, ManyToMany, ManyToOne, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy';

import { Recurrency } from '@utils/budget';

import { Account } from './Account';
import { Budget } from './Budget';
import { Category } from './Category';

@Entity()
@Index({ name: 'budget_template_category_category_key_index', properties: ['categoryKey'] })
@Index({ properties: ['budgetKey', 'year', 'month'] }) // Index for budget queries by year/month
@Unique({ properties: ['budgetKey', 'categoryKey', 'year', 'month'] })
export class BudgetTemplateCategory {
  @ManyToMany({
    entity: () => Account,
    owner: true,
  })
  accounts = new Collection<Account>(this);

  /**
   * An amount set for this month on top of the plan and what rollover carries in, in the budget's
   * currency: a starting balance, or a correction. Negative takes out. Null for none, and always
   * null with rollover off. It counts in this month only and is never copied to another
   * (`services/budget/budget-adjustment.ts`).
   */
  @Property({ columnType: 'numeric(18, 4)', nullable: true })
  adjustment?: null | number;

  @Property({ columnType: 'numeric(18, 4)', default: 0 })
  amountBudgeted?: number;

  @Index()
  @ManyToOne({ cascade: [], entity: () => Budget, fieldName: 'budget_key' })
  budgetKey: Rel<Budget>;

  @PrimaryKey()
  budgetTemplateCategoryKey!: number;

  @ManyToOne({ cascade: [], entity: () => Category, fieldName: 'category_key' })
  categoryKey: Rel<Category>;

  @Index()
  @Property()
  month!: number;

  @Enum(() => Recurrency)
  recurrency?: Recurrency = Recurrency.MONTHLY;

  /**
   * This month takes part in rollover: it receives what the month before left over (when that
   * month takes part too) and passes its own leftover on. Computed on read
   * (`services/budget/budget-rollover.ts`); nothing derived is stored.
   */
  @Property({ default: false })
  rolloverEnabled = false;

  @Index()
  @Property()
  year!: number;
}
