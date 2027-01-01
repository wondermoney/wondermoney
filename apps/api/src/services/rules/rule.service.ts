import { isDeepStrictEqual } from 'node:util';

import { LockMode, UniqueConstraintViolationException } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';

import type { TenantContext } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { Currency } from '@entity/Currency';
import { Rule, RuleMatchMode } from '@entity/Rule';
import { Tag } from '@entity/Tag';
import { Tenant } from '@entity/Tenant';
import { TransactionType } from '@entity/TransactionType';
import { writableAccountWhere } from '@service/account/account-access';
import { findAssignableCategory } from '@service/transaction/household-category';
import { findListedMerchant, findMerchantNames } from '@service/transaction/merchant-visibility';
import { getRef } from '@utils/em-helpers';
import { BadRequestError, ConflictError, ERROR_CODE, NotFoundError } from '@utils/errors';
import type { CreateRuleInput, UpdateRuleInput } from '@validators/rule';

import { RULE_DEFINITION_VERSION, type RuleAction, type RuleCondition, ruleConditionsSchema, type RuleMatch, UNCATEGORIZED } from './rule-schema';

/**
 * Managing a household's rules: create, change, delete and reorder.
 *
 * Every read and write is scoped by the explicit tenant passed in (and, in a request, by the
 * tenant filter too). Whatever a rule names (categories, merchants, tags) must be something its
 * owner can see in the household, and an account one they can change; a reference that is not is
 * refused with a 400 naming the condition or action, whether it is unknown, deleted, another
 * household's, a merchant the merchant list leaves out for the owner, or a private account the owner
 * cannot see or can only view. A merchant the rule already has can stay ({@link findKeptMerchantKeys}).
 * Running rules lives elsewhere (`rule-application.service.ts`).
 */

/** Bounds the rules evaluated per transaction. */
export const MAX_RULES_PER_HOUSEHOLD = 200;
const CREATE_ATTEMPTS = 3;

export const ruleLimitReached = () =>
  new BadRequestError(`A household can have at most ${MAX_RULES_PER_HOUSEHOLD} rules`, ERROR_CODE.RULE_LIMIT_REACHED, { max: String(MAX_RULES_PER_HOUSEHOLD) });

export interface RuleDto {
  actions: RuleAction[];
  active: boolean;
  conditions: RuleCondition[];
  createdAt: Date;
  match: RuleMatch;
  name: string;
  /** The member the rule acts for: it only touches transactions they can see. */
  ownerAppuserKey: null | number;
  position: number;
  ruleKey: number;
  stopProcessing: boolean;
  updatedAt: Date;
}

const toRuleDto = (rule: Rule): RuleDto => ({
  actions: rule.actions,
  active: rule.active,
  conditions: rule.conditions,
  createdAt: rule.createdAt,
  match: rule.match,
  name: rule.name,
  ownerAppuserKey: rule.ownerAppuserKey?.appuserKey ?? null,
  position: rule.position,
  ruleKey: rule.ruleKey,
  stopProcessing: rule.stopProcessing,
  updatedAt: rule.updatedAt,
});

const toMatchMode = (match: RuleMatch): RuleMatchMode => (match === 'any' ? RuleMatchMode.ANY : RuleMatchMode.ALL);

/** The household's live rules in run order. */
export async function listRules(em: EntityManager, tenantKey: number): Promise<RuleDto[]> {
  return (await findLiveRules(em, tenantKey)).map(toRuleDto);
}

async function findLiveRules(em: EntityManager, tenantKey: number): Promise<Rule[]> {
  return em.find(Rule, { deletedAt: null, tenantKey: getRef(em, Tenant, tenantKey) }, { orderBy: { position: 'asc', ruleKey: 'asc' } });
}

/** The merchants these actions name by key. */
export const merchantKeysOf = (actions: readonly RuleAction[]): number[] =>
  actions.flatMap((action) => (action.type === 'set_merchant' && action.merchantId !== undefined ? [action.merchantId] : []));

/** What a rule matches: its conditions and match mode, without what it does. */
interface RuleMatching {
  conditions: RuleCondition[];
  match: RuleMatchMode;
}

/** Whether both match the same, conditions compared as the validator normalises them. */
function matchTheSame(one: RuleMatching, other: RuleMatching): boolean {
  const normalised = (conditions: RuleCondition[]) => ruleConditionsSchema.safeParse(conditions).data ?? conditions;
  return one.match === other.match && isDeepStrictEqual(normalised(one.conditions), normalised(other.conditions));
}

/**
 * The merchants of `rules` that a rule the actor saves with `matching` can keep: every one of a rule
 * that matches the same, and otherwise those whose name the actor may be told. A rule that comes to
 * match other transactions names its merchant as new.
 */
async function findKeptMerchantKeys(em: EntityManager, actor: TenantContext, rules: readonly Rule[], matching: RuleMatching): Promise<number[]> {
  const unchanged = rules.filter((rule) => matchTheSame(rule, matching)).flatMap((rule) => merchantKeysOf(rule.actions));
  const names = await findMerchantNames(em, actor.tenantKey, actor.appuserKey, rules.flatMap((rule) => merchantKeysOf(rule.actions)));
  return [...unchanged, ...names.keys()];
}

/** The merchants an unsaved rule can name because a live rule of the household has them ({@link findKeptMerchantKeys}). */
export async function findKeptMerchantKeysOfDraft(em: EntityManager, actor: TenantContext, draft: { conditions: RuleCondition[]; match: RuleMatch }): Promise<number[]> {
  return findKeptMerchantKeys(em, actor, await findLiveRules(em, actor.tenantKey), { conditions: draft.conditions, match: toMatchMode(draft.match) });
}

/** A new rule runs after every existing one. */
export async function createRule(em: EntityManager, actor: TenantContext, input: CreateRuleInput): Promise<RuleDto> {
  await assertReferencesVisible(em, actor, input.conditions, input.actions);
  for (let attempt = 1; ; attempt++) {
    const existing = await findLiveRules(em, actor.tenantKey);
    if (existing.length >= MAX_RULES_PER_HOUSEHOLD) throw ruleLimitReached();
    const rule = new Rule();
    rule.actions = input.actions;
    rule.active = input.active;
    rule.conditions = input.conditions;
    rule.match = toMatchMode(input.match);
    rule.name = input.name;
    rule.ownerAppuserKey = getRef(em, Appuser, actor.appuserKey);
    rule.position = Math.max(-1, ...existing.map((other) => other.position)) + 1;
    rule.stopProcessing = input.stopProcessing;
    rule.tenantKey = getRef(em, Tenant, actor.tenantKey);
    rule.version = RULE_DEFINITION_VERSION;
    try {
      // Its own transaction, a savepoint inside the caller's: a refused insert leaves the caller's usable.
      await em.transactional((tx) => tx.persist(rule).flush());
      return toRuleDto(rule);
    } catch (error) {
      // Two rules created at once took the same position: try again at the new end.
      if (!(error instanceof UniqueConstraintViolationException) || attempt >= CREATE_ATTEMPTS) throw error;
      em.clear();
    }
  }
}

/**
 * Change a rule. A change that can widen what the rule matches makes the actor its owner, and the
 * whole resulting rule must then name only what the actor may use: new conditions or actions, a
 * different match mode, or switching the rule back on. Otherwise a member could point the other's
 * rule at that member's private account while it still acts as them. Renaming the rule, switching
 * it off, changing its stop setting, or sending the values it already has keeps its owner: the stop
 * setting only changes how the owner's own rules combine, as reordering and deleting do.
 *
 * The rule is locked while it is judged and written, so of two edits at once the second is judged
 * against what the first one left.
 */
export async function updateRule(em: EntityManager, actor: TenantContext, ruleKey: number, input: UpdateRuleInput): Promise<RuleDto> {
  return em.transactional((txEm) => updateLockedRule(txEm, actor, ruleKey, input));
}

async function updateLockedRule(em: EntityManager, actor: TenantContext, ruleKey: number, input: UpdateRuleInput): Promise<RuleDto> {
  const rule = await findLiveRule(em, actor.tenantKey, ruleKey, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true });
  const match = input.match === undefined ? undefined : toMatchMode(input.match);
  const widens = input.conditions !== undefined
    || input.actions !== undefined
    || (match !== undefined && match !== rule.match)
    || (input.active === true && !rule.active);
  if (widens) {
    const conditions = input.conditions ?? rule.conditions;
    const actions = input.actions ?? rule.actions;
    const kept = await findKeptMerchantKeys(em, actor, [rule], { conditions, match: match ?? rule.match });
    await assertReferencesVisible(em, actor, conditions, actions, kept);
    rule.conditions = conditions;
    rule.actions = actions;
    rule.ownerAppuserKey = getRef(em, Appuser, actor.appuserKey);
    rule.version = RULE_DEFINITION_VERSION;
  }
  if (input.active !== undefined) rule.active = input.active;
  if (match !== undefined) rule.match = match;
  if (input.name !== undefined) rule.name = input.name;
  if (input.stopProcessing !== undefined) rule.stopProcessing = input.stopProcessing;
  await em.flush();
  return toRuleDto(rule);
}

/** Soft delete. The positions of the rules left keep their order; gaps are fine. */
export async function deleteRule(em: EntityManager, actor: TenantContext, ruleKey: number): Promise<void> {
  const rule = await findLiveRule(em, actor.tenantKey, ruleKey);
  rule.deletedAt = new Date();
  await em.flush();
}

/**
 * Put the household's rules in the order of `ruleKeys`, which must be exactly its live rules.
 * Positions are unique per household, so they move in two steps inside one transaction: first
 * to negative placeholders, then to their new values, never colliding on the way.
 */
export async function reorderRules(em: EntityManager, actor: TenantContext, ruleKeys: number[]): Promise<RuleDto[]> {
  return em.transactional(async (txEm) => {
    const rules = await findLiveRules(txEm, actor.tenantKey);
    const byKey = new Map(rules.map((rule) => [rule.ruleKey, rule]));
    if (ruleKeys.length !== rules.length || ruleKeys.some((key) => !byKey.has(key))) {
      throw new ConflictError('The list must name every rule of the household exactly once', ERROR_CODE.RULE_ORDER_STALE);
    }
    const ordered = ruleKeys.flatMap((key) => byKey.get(key) ?? []);
    ordered.forEach((rule, index) => (rule.position = -(index + 1)));
    await txEm.flush();
    ordered.forEach((rule, index) => (rule.position = index));
    await txEm.flush();
    return ordered.map(toRuleDto);
  });
}

async function findLiveRule(em: EntityManager, tenantKey: number, ruleKey: number, options: { lockMode?: LockMode.PESSIMISTIC_WRITE; refresh?: boolean } = {}): Promise<Rule> {
  const rule = await em.findOne(Rule, { deletedAt: null, ruleKey, tenantKey: getRef(em, Tenant, tenantKey) }, options);
  if (!rule) throw new NotFoundError('Rule not found');
  return rule;
}

/**
 * Refuse a rule naming anything the actor cannot see in their household, or an account they
 * cannot change: a rule acts only on accounts its owner can change, so an account they can only
 * view would leave the rule silently doing nothing there. The message and `details.path` name the
 * offending condition or action, like a validation error. `keptMerchantKeys` are merchants a rule already
 * there has and can keep ({@link findKeptMerchantKeys}), so they are not looked at.
 */
export async function assertReferencesVisible(em: EntityManager, actor: TenantContext, conditions: RuleCondition[], actions: RuleAction[], keptMerchantKeys: readonly number[] = []): Promise<void> {
  const refuse = (path: string, what: string) => {
    throw new BadRequestError(`Validation error: ${what} not found at "${path}"`, ERROR_CODE.RULE_REFERENCE_NOT_FOUND, { path });
  };

  for (const [index, condition] of conditions.entries()) {
    const path = `body.conditions[${index}].values`;
    switch (condition.field) {
      case 'account':
        if (!(await accountsWritable(em, actor, condition.values))) refuse(path, 'Account');
        break;
      case 'category':
        for (const value of condition.values) {
          if (value !== UNCATEGORIZED && !(await findAssignableCategory(em, actor.tenantKey, value))) refuse(path, 'Category');
        }
        break;
      case 'currency': {
        const found = await em.count(Currency, { code: { $in: condition.values } });
        if (found !== condition.values.length) refuse(path, 'Currency');
        break;
      }
      case 'transactionType': {
        const known = new Set((await em.find(TransactionType, {})).map((type) => type.name.toUpperCase()));
        if (condition.values.some((value) => !known.has(value))) refuse(path, 'Transaction type');
        break;
      }
      default:
        break;
    }
  }

  const tenant = getRef(em, Tenant, actor.tenantKey);
  for (const [index, action] of actions.entries()) {
    const path = `body.actions[${index}]`;
    switch (action.type) {
      case 'add_tags': {
        const found = await em.count(Tag, { deletedAt: null, tagKey: { $in: action.tagIds }, tenantKey: tenant });
        if (found !== action.tagIds.length) refuse(`${path}.tagIds`, 'Tag');
        break;
      }
      case 'set_category':
        if (!(await findAssignableCategory(em, actor.tenantKey, action.categoryId))) refuse(`${path}.categoryId`, 'Category');
        break;
      case 'set_merchant':
        if (action.merchantId !== undefined && !keptMerchantKeys.includes(action.merchantId)
          && !(await findListedMerchant(actor.tenantKey, actor.appuserKey, action.merchantId))) refuse(`${path}.merchantId`, 'Merchant');
        break;
      default:
        break;
    }
  }
}

/** Accounts of the household the actor can change: shared ones, their own, and private ones shared with them for writing. */
async function accountsWritable(em: EntityManager, actor: TenantContext, accountKeys: number[]): Promise<boolean> {
  const found = await em.count(Account, {
    ...writableAccountWhere(actor.appuserKey),
    accountKey: { $in: accountKeys },
    deletedAt: null,
    tenantKey: getRef(em, Tenant, actor.tenantKey),
  });
  return found === accountKeys.length;
}
