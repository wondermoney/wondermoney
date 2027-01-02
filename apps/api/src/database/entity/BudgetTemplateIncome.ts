import type { Rel } from '@mikro-orm/core';
import { Entity, Enum, ManyToOne, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';

import { Recurrency } from '@utils/budget';

import { Budget } from './Budget';

@Entity()
export class BudgetTemplateIncome {
  /** The amount for the month, with the budget's currency's decimals, two at least (`budget-incomes.ts`). */
  @Property({ columnType: 'numeric(18, 4)', default: 0 })
  amount!: number;

  @ManyToOne({ cascade: [], entity: () => Budget, fieldName: 'budget_key' })
  budgetKey: Rel<Budget>;

  @PrimaryKey()
  budgetTemplateIncomeKey!: number;

  @Property({ columnType: 'text', nullable: false })
  name!: string;

  /** The only budget month (YYYYMM) receiving this payment. Null for a monthly equivalent. */
  @Property({ nullable: true, type: 'integer' })
  oneTimeMonth?: null | number;

  @Enum()
  recurrency: Recurrency = Recurrency.MONTHLY;
}
