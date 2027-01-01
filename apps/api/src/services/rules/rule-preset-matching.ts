import { isDeepStrictEqual } from 'node:util';

import type { EntityManager } from '@mikro-orm/postgresql';
import { RULE_PRESETS } from '@wondermoney/shared';

import { Category } from '@entity/Category';
import { Tenant } from '@entity/Tenant';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { getRef } from '@utils/em-helpers';

import type { EvaluableRule } from './rule-engine';
import { type ExportedRule, exportedRuleSchema } from './rule-export.schema';

// The text narrows the search. All conditions and actions must still match.
const firstDescription = (rule: EvaluableRule | ExportedRule) => rule.conditions.find((condition) => condition.field === 'description')?.value;
const presets = RULE_PRESETS.flatMap((preset) => preset.rules.map((rule) => exportedRuleSchema.parse(rule)));
const byDescription = Map.groupBy(presets, firstDescription);

/**
 * Installed presets are ordinary rules with no origin field. Match the entire definition, so
 * older installs and exact copies behave alike, and changing a category or condition makes a
 * rule personal. The editor previews the same definition without a name or switches. Renaming,
 * reordering and changing whether later rules run leave this rule's category priority intact.
 * Resolve only candidate references, once per run, including merchants linked at import.
 */
export async function presetRuleKeys(em: EntityManager, rules: readonly EvaluableRule[], tenantKey: number): Promise<Set<number>> {
  const candidates = rules.flatMap((rule) => (byDescription.get(firstDescription(rule)) ?? [])
    .filter((preset) => preset.match === rule.match
      && isDeepStrictEqual(preset.conditions, rule.conditions) && preset.actions.length === rule.actions.length)
    .map((preset) => ({ preset, rule })));
  const actions = candidates.flatMap(({ rule }) => rule.actions);
  const categoryIds = actions.flatMap((action) => action.type === 'set_category' ? [action.categoryId] : []);
  if (!categoryIds.length) return new Set();
  const merchantIds = actions.flatMap((action) => action.type === 'set_merchant' && action.merchantId ? [action.merchantId] : []);
  const [categories, merchants] = await Promise.all([
    em.find(Category, { categoryKey: { $in: categoryIds }, deletedAt: null, isSystemCategory: true, tenantKey: null }, { fields: ['categoryKey', 'name'] }),
    merchantIds.length ? em.find(TransactionMerchant, { deletedAt: null, tenantKey: getRef(em, Tenant, tenantKey), transactionMerchantKey: { $in: merchantIds } }, { fields: ['name', 'transactionMerchantKey'] }) : [],
  ]);
  const systemNames = new Map(categories.map((category) => [category.categoryKey, category.name]));
  const merchantNames = new Map(merchants.map((merchant) => [merchant.transactionMerchantKey, merchant.name.trim().toLocaleLowerCase()]));
  const matched = new Set<number>();
  for (const { preset, rule } of candidates) {
    const same = rule.actions.every((action, index) => {
      const expected = preset.actions[index];
      if (action.type === 'set_category') {
        return expected?.type === 'set_category' && typeof expected.category === 'object' && 'system' in expected.category && expected.category.system === systemNames.get(action.categoryId);
      }
      if (action.type === 'set_merchant') {
        if (expected?.type !== 'set_merchant') return false;
        return action.merchantId === undefined ? action.merchantName === expected.merchant : merchantNames.get(action.merchantId) === expected.merchant.toLocaleLowerCase();
      }
      return isDeepStrictEqual(expected, action);
    });
    if (same) matched.add(rule.ruleKey);
  }
  return matched;
}
