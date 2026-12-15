import type { EntityManager } from '@mikro-orm/postgresql';
import { type RawBuilder, sql } from 'kysely';

import { sqlQuery } from '@app/database/sql';
import type { RuleAction } from '@service/rules/rule-schema';
import { fingerprintOf } from '@service/rules/rule-suggestion.service';

import { resolveHouseholdMerchant } from './household-merchant';
import { normalizeMerchantName } from './merchant-normalization';

/**
 * Splits the merchants with no household (bank sync and imports created those before they named
 * merchants per household) into each household's own: for every household whose transactions,
 * templates or rules use such a merchant (deleted ones too), the household's own merchant of that
 * normalized name (an existing one, or a new copy), and everything of the household that named the
 * shared one moves to it. Run by an operator through `database/scripts/split-shared-merchants.ts`;
 * there is no job.
 *
 * A merchant of another household that the household's rows name (before they named merchants per
 * household, sync and imports sometimes matched another household's merchant by its exact name) is
 * treated the same way, deleted or not, with two differences: it is never edited nor retired (it is
 * its own household's, with that household's rows), and the household's copy takes only its name,
 * not its website or logo (the other household's choices). "Shared merchant" below covers both.
 *
 * What moves, per household, in one database transaction per household:
 *
 * - every transaction of the household on the shared merchant, deleted ones too, each with an audit
 *   entry (`SYSTEM_EDIT`, source {@link AUDIT_SOURCE}, `transactionMerchantKey` from and to);
 * - its templates, and the `set_merchant` actions of its rules;
 * - the live learned mappings and votes of its active members (a mapping or vote is a person's, not
 *   a household's): moved when it is the person's only household, copied when they are an active
 *   member of another one too, so each of their households' merchants learns them. One that the
 *   household's merchant already has for the same category is merged into it: votes add up, the
 *   later mapping wins, and a moved one is retired;
 * - "don't suggest this again" on a rule suggestion for the shared merchant, carried to the
 *   household's merchant for the same people.
 *
 * When only deleted rows of the household name the shared merchant, its copy is created deleted:
 * those rows point at a row of their own household, and the name, which no live row of the
 * household shows, stays out of its merchant lists and searches. Naming it again later (a sync, an
 * entry) finds no live merchant of that name and creates one. A household merchant that is live
 * already is merged into as usual.
 *
 * A new copy takes the shared merchant's name and its website when it had one, and its logo only
 * when this household is the only one that uses it (the logo is a household's choice); an existing
 * merchant of the household keeps its own website and logo, and takes them only when it had none.
 * A shared merchant with nothing left once its name is normalized is left as it is and reported. A
 * shared merchant no transaction, template or rule of any household names any more is soft-deleted;
 * a run over every household also retires the ones nothing names. Mappings and votes left on a
 * retired merchant are no longer read: no row names it.
 *
 * A dry run (`apply: false`) only reads. A second apply finds nothing left to move. A household that
 * fails is reported and left as it was; the others go on. Reads and writes carry their household
 * explicitly: the tenant filter is off outside a request. Run it once the API and worker run the
 * version that names merchants per household, so no sync attaches a row to a shared merchant
 * meanwhile.
 */

export const AUDIT_SOURCE = 'merchant-household-split';

export interface HouseholdMerchantSplitReport {
  /** Why the household's run failed; nothing of it was written. */
  failure?: string;
  /** Shared merchants this household's run retired (dry run: would retire). */
  retired: number[];
  splits: MerchantSplit[];
  tenantKey: number;
  /** Shared merchants the household uses whose name is nothing once normalized: left as they are. */
  unnamed: number[];
}

export interface MerchantSplit {
  /**
   * A new household merchant; a new one created deleted (`create_deleted`) when only deleted rows of
   * the household name it, so its name stays out of the household's lists; or one the household
   * already had at the time of the move (or this run created for another shared merchant of the same
   * name).
   */
  action: 'create' | 'create_deleted' | 'merge';
  dismissals: number;
  /** The shared merchant. */
  from: number;
  /** Live mappings of the household's active members, moved or copied. */
  mappings: number;
  /** `from` is another household's merchant, left as it is, rather than one with no household. */
  otherHousehold: boolean;
  /** Live rules; deleted ones are rewritten too, uncounted. */
  rules: number;
  templates: number;
  /** The household's merchant; null in a dry run for one it would create. */
  to: null | number;
  /** Rows moved, deleted ones included. */
  transactions: number;
  votes: number;
}

export interface SharedMerchantSplitReport {
  households: HouseholdMerchantSplitReport[];
  /** Shared merchants nothing named, retired at the end of a run over every household (dry run: would retire). */
  unusedRetired: number;
}

/** A household's active members: those for whom it is their only household, and those active in another too. */
interface Members {
  elsewhere: number[];
  sole: number[];
}

interface SharedMerchant {
  key: number;
  logo_url: null | string;
  name: string;
  /** Null for a merchant with no household; else the other household that owns it. */
  tenant_key: null | number;
  website: null | string;
}

interface SplitScope {
  apply: boolean;
  /** Households whose references count as moved when deciding what nothing uses any more: a dry run's earlier households, which it did not move. */
  movedTenants: number[];
}

/** Plans, and with `apply` performs, the split for every household that uses a shared merchant, or for one (`tenantKey`). */
export async function splitSharedMerchants(em: EntityManager, options: { apply: boolean; tenantKey?: number }): Promise<SharedMerchantSplitReport> {
  const tenantKeys = options.tenantKey === undefined ? await householdsUsingSharedMerchants(em.fork()) : [options.tenantKey];
  const households: HouseholdMerchantSplitReport[] = [];
  const processed: number[] = [];
  for (const tenantKey of tenantKeys) {
    const scope: SplitScope = { apply: options.apply, movedTenants: options.apply ? [] : [...processed, tenantKey] };
    try {
      const report = options.apply
        ? await em.fork().transactional((tx) => splitHousehold(tx, tenantKey, scope))
        : await splitHousehold(em.fork(), tenantKey, scope);
      households.push(report);
      processed.push(tenantKey);
    } catch (error) {
      households.push({ failure: errorText(error), retired: [], splits: [], tenantKey, unnamed: [] });
    }
  }
  if (options.tenantKey !== undefined) return { households, unusedRetired: 0 };
  // The rest of the shared merchants: nothing names them, so no household gets a copy.
  // A dry run counts its households' references as moved: not those of the merchants it leaves as they are.
  const leftOut = households.flatMap((household) => [...household.retired, ...household.unnamed]);
  const unused = await unreferencedSharedMerchants(em.fork(), null, options.apply ? [] : processed, leftOut);
  if (options.apply) await retire(em.fork(), unused);
  return { households, unusedRetired: unused.length };
}

async function moveMerchant(em: EntityManager, input: { carried: { appuserKey: number; categoryKey: number }[]; from: SharedMerchant; members: Members; owner: number; rules: { actions: unknown; rule_key: number }[]; tenantKey: number; to: number }): Promise<void> {
  const { from, members, owner, tenantKey, to } = input;
  const db = sqlQuery(em);
  // Another household's merchant is never written to, and its website and logo are that household's choices.
  const shared = from.tenant_key === null;
  if (shared && from.website) await sql`update transaction_merchant set website = ${from.website}, updated_at = now() where transaction_merchant_key = ${to} and website is null`.execute(db);
  if (shared && from.logo_url) {
    // A logo is one household's choice: it goes with the merchant only when this household is the
    // only one naming it. Otherwise it is dropped, so a later household's run does not take it either.
    const users = await householdsNaming(em, from.key);
    if (users.length === 1 && users[0] === tenantKey) await sql`update transaction_merchant set logo_url = ${from.logo_url}, updated_at = now() where transaction_merchant_key = ${to} and logo_url is null`.execute(db);
    else await sql`update transaction_merchant set logo_url = null, updated_at = now() where transaction_merchant_key = ${from.key} and tenant_key is null`.execute(db);
  }

  await sql`
    with moved as (
      update "transaction" set transaction_merchant_key = ${to}
      where tenant_key = ${tenantKey} and transaction_merchant_key = ${from.key}
      returning transaction_key, account_key, appuser_key)
    insert into transaction_audit_log (transaction_key, account_key, appuser_key, tenant_key, event_type, actor_type, source, changes, created_at, updated_at)
    select moved.transaction_key, moved.account_key, coalesce(moved.appuser_key, ${owner}), ${tenantKey}, 'system_edit', 'system', ${AUDIT_SOURCE},
      jsonb_build_object('transactionMerchantKey', jsonb_build_object('from', ${from.key}::int, 'to', ${to}::int)), now(), now()
    from moved`.execute(db);
  await sql`update transaction_template set transaction_merchant_key = ${to} where tenant_key = ${tenantKey} and transaction_merchant_key = ${from.key}`.execute(db);

  for (const rule of input.rules) {
    if (!merchantIdsOf(rule.actions).includes(from.key)) continue;
    const actions = (rule.actions as RuleAction[]).map((action) => (action.type === 'set_merchant' && action.merchantId === from.key ? { ...action, merchantId: to } : action));
    rule.actions = actions;
    await sql`update rule set actions = ${JSON.stringify(actions)}::jsonb where rule_key = ${rule.rule_key} and tenant_key = ${tenantKey}`.execute(db);
  }

  if (members.sole.length > 0) {
    const sole = members.sole;
    // Mappings: one the household's merchant already has for the category keeps the later choice.
    await sql`
      update appuser_merchant_category t set deleted_at = null, updated_at = s.updated_at, source = s.source
      from appuser_merchant_category s
      where s.transaction_merchant_key = ${from.key} and s.deleted_at is null and s.appuser_key = any(${sole}::int[])
        and t.appuser_key = s.appuser_key and t.transaction_merchant_key = ${to} and t.category_key = s.category_key and s.updated_at > t.updated_at`.execute(db);
    await sql`
      update appuser_merchant_category s set deleted_at = now(), updated_at = now()
      where s.transaction_merchant_key = ${from.key} and s.deleted_at is null and s.appuser_key = any(${sole}::int[])
        and exists (select 1 from appuser_merchant_category t where t.appuser_key = s.appuser_key and t.transaction_merchant_key = ${to} and t.category_key = s.category_key)`.execute(db);
    await sql`update appuser_merchant_category set transaction_merchant_key = ${to} where transaction_merchant_key = ${from.key} and deleted_at is null and appuser_key = any(${sole}::int[])`.execute(db);

    // Votes: one the household's merchant already has for the category and source adds up.
    await sql`
      update transaction_category_stats t set
        count = case when t.deleted_at is null then t.count + s.count else s.count end,
        "default" = case when t.deleted_at is null then t."default" or s."default" else s."default" end,
        deleted_at = null, updated_at = greatest(t.updated_at, s.updated_at)
      from transaction_category_stats s
      where s.transaction_merchant_key = ${from.key} and s.deleted_at is null and s.appuser_key = any(${sole}::int[])
        and t.transaction_merchant_key = ${to} and t.category_key = s.category_key and t.source = s.source and t.appuser_key = s.appuser_key`.execute(db);
    await sql`
      update transaction_category_stats s set deleted_at = now(), updated_at = now()
      where s.transaction_merchant_key = ${from.key} and s.deleted_at is null and s.appuser_key = any(${sole}::int[])
        and exists (select 1 from transaction_category_stats t where t.transaction_merchant_key = ${to} and t.category_key = s.category_key and t.source = s.source and t.appuser_key = s.appuser_key)`.execute(db);
    await sql`update transaction_category_stats set transaction_merchant_key = ${to} where transaction_merchant_key = ${from.key} and deleted_at is null and appuser_key = any(${sole}::int[])`.execute(db);
  }

  if (members.elsewhere.length > 0) {
    // A person active in another household too: copied, so the other household's run copies them as well.
    const elsewhere = members.elsewhere;
    await sql`
      insert into appuser_merchant_category (created_at, updated_at, appuser_key, transaction_merchant_key, category_key, source)
      select s.created_at, s.updated_at, s.appuser_key, ${to}, s.category_key, s.source from appuser_merchant_category s
      where s.transaction_merchant_key = ${from.key} and s.deleted_at is null and s.appuser_key = any(${elsewhere}::int[])
      on conflict (appuser_key, transaction_merchant_key, category_key) do update
        set deleted_at = null, updated_at = excluded.updated_at, source = excluded.source
        where excluded.updated_at > appuser_merchant_category.updated_at`.execute(db);
    await sql`
      insert into transaction_category_stats (created_at, updated_at, transaction_merchant_key, category_key, appuser_key, count, source, "default")
      select s.created_at, s.updated_at, ${to}, s.category_key, s.appuser_key, s.count, s.source, s."default" from transaction_category_stats s
      where s.transaction_merchant_key = ${from.key} and s.deleted_at is null and s.appuser_key = any(${elsewhere}::int[])
      on conflict (transaction_merchant_key, category_key, source, appuser_key) do update set
        count = case when transaction_category_stats.deleted_at is null then transaction_category_stats.count + excluded.count else excluded.count end,
        "default" = case when transaction_category_stats.deleted_at is null then transaction_category_stats."default" or excluded."default" else excluded."default" end,
        deleted_at = null, updated_at = greatest(transaction_category_stats.updated_at, excluded.updated_at)`.execute(db);
  }

  for (const { appuserKey, categoryKey } of input.carried) {
    await sql`
      insert into rule_suggestion_dismissal (appuser_key, fingerprint, created_at) values (${appuserKey}, ${fingerprintOf('merchant', String(to), categoryKey)}, now())
      on conflict (appuser_key, fingerprint) do nothing`.execute(db);
  }
}

async function splitHousehold(em: EntityManager, tenantKey: number, scope: SplitScope): Promise<HouseholdMerchantSplitReport> {
  const rules = await rows<{ actions: unknown; deleted_at: null | string; rule_key: number }>(em, sql`select rule_key, actions, deleted_at from rule where tenant_key = ${tenantKey} order by rule_key`);
  const ruleMerchants = rules.flatMap((rule) => merchantIdsOf(rule.actions));
  // Deleted rows too: a deleted transaction, template or rule left on a retired merchant would name nothing live.
  // A live merchant with no household, or another household's, deleted or not.
  const named = await rows<SharedMerchant>(em, sql`
    select m.transaction_merchant_key as key, m.name, m.website, m.logo_url, m.tenant_key from transaction_merchant m
    where ((m.tenant_key is null and m.deleted_at is null) or m.tenant_key <> ${tenantKey}) and m.transaction_merchant_key in (
      select t.transaction_merchant_key from "transaction" t where t.tenant_key = ${tenantKey} and t.transaction_merchant_key is not null
      union select tt.transaction_merchant_key from transaction_template tt where tt.tenant_key = ${tenantKey} and tt.transaction_merchant_key is not null
      union select unnest(${ruleMerchants}::int[]))
    order by m.transaction_merchant_key`);
  const unnamed = named.filter((merchant) => !normalizeMerchantName(merchant.name)).map((merchant) => merchant.key);
  if (named.length === unnamed.length) return { retired: [], splits: [], tenantKey, unnamed };
  // The ones a live row of the household names: those get a live merchant, and go first, so a
  // shared merchant of the same name only deleted rows name merges into it.
  const liveRuleMerchants = rules.filter((rule) => rule.deleted_at === null).flatMap((rule) => merchantIdsOf(rule.actions));
  const liveKeys = named.map((merchant) => merchant.key);
  const live = new Set((await rows<{ key: number }>(em, sql`
    select t.transaction_merchant_key as key from "transaction" t where t.tenant_key = ${tenantKey} and t.deleted_at is null and t.transaction_merchant_key = any(${liveKeys}::int[])
    union select tt.transaction_merchant_key from transaction_template tt where tt.tenant_key = ${tenantKey} and tt.deleted_at is null and tt.transaction_merchant_key = any(${liveKeys}::int[])`)).map((row) => row.key).concat(liveRuleMerchants));
  const shared = named.filter((merchant) => normalizeMerchantName(merchant.name)).sort((a, b) => Number(live.has(b.key)) - Number(live.has(a.key)) || a.key - b.key);
  const keys = shared.map((merchant) => merchant.key);

  // The household's own merchants by normalized name; one stored without it is read by its name.
  const own = new Map<string, number>();
  const ownRows = await rows<{ key: number; name: string; normalized_name: null | string }>(em, sql`
    select transaction_merchant_key as key, name, normalized_name from transaction_merchant
    where tenant_key = ${tenantKey} and deleted_at is null order by (normalized_name is null), transaction_merchant_key`);
  for (const row of ownRows) {
    const normalized = row.normalized_name ?? normalizeMerchantName(row.name);
    if (!own.has(normalized)) own.set(normalized, row.key);
  }

  // The people whose learned signals move (this is their only household) or are copied (they are active in another too).
  const memberRows = await rows<{ appuser_key: number; elsewhere: boolean }>(em, sql`
    select m.appuser_key, exists (select 1 from appuser_tenant o where o.appuser_key = m.appuser_key and o.tenant_key <> ${tenantKey} and o.record_active and o.deleted_at is null) as elsewhere
    from appuser_tenant m where m.tenant_key = ${tenantKey} and m.record_active and m.deleted_at is null`);
  const members: Members = { elsewhere: memberRows.filter((row) => row.elsewhere).map((row) => row.appuser_key), sole: memberRows.filter((row) => !row.elsewhere).map((row) => row.appuser_key) };
  const everyMember = [...members.sole, ...members.elsewhere];
  const counts = await countsOf(em, tenantKey, keys, everyMember);
  const dismissed = await dismissalsOf(em, tenantKey, keys, everyMember);

  const splits: MerchantSplit[] = [];
  // Merchants this run planned or created, by normalized name: live ones, and deleted copies.
  const planned = new Map<string, null | number>();
  const plannedDeleted = new Map<string, null | number>();
  const owner = (await rows<{ owner_appuser_key: number }>(em, sql`select owner_appuser_key from tenant where tenant_key = ${tenantKey}`))[0]?.owner_appuser_key;
  if (owner === undefined) throw new Error(`Household ${tenantKey} not found`);
  for (const merchant of shared) {
    const normalized = normalizeMerchantName(merchant.name);
    const hasLive = own.has(normalized) || planned.has(normalized);
    const deletedOnly = !live.has(merchant.key) && !hasLive;
    const existing = deletedOnly ? plannedDeleted.get(normalized) : own.get(normalized) ?? planned.get(normalized);
    const action = hasLive || (deletedOnly && plannedDeleted.has(normalized)) ? 'merge' : deletedOnly ? 'create_deleted' : 'create';
    const carried = dismissed.get(merchant.key) ?? [];
    const split: MerchantSplit = {
      action,
      dismissals: carried.length,
      from: merchant.key,
      mappings: counts.mappings.get(merchant.key) ?? 0,
      otherHousehold: merchant.tenant_key !== null,
      rules: rules.filter((rule) => rule.deleted_at === null && merchantIdsOf(rule.actions).includes(merchant.key)).length,
      templates: counts.templates.get(merchant.key) ?? 0,
      to: existing ?? null,
      transactions: counts.transactions.get(merchant.key) ?? 0,
      votes: counts.votes.get(merchant.key) ?? 0,
    };
    splits.push(split);
    if (!scope.apply) {
      (deletedOnly ? plannedDeleted : planned).set(normalized, existing ?? null);
      continue;
    }
    let to = existing;
    if (deletedOnly && (to === undefined || to === null)) {
      to = await createDeletedCopy(em, tenantKey, merchant.name);
      plannedDeleted.set(normalized, to);
    } else if (to === undefined || to === null) {
      // What the household has at the time of the move decides: a merchant of that name written
      // since the read above (a sync) is merged into, not reported as new.
      const resolved = await resolveHouseholdMerchant(em, tenantKey, merchant.name);
      if (!resolved) throw new Error(`Shared merchant ${merchant.key} has no name`);
      to = resolved.merchant.transactionMerchantKey;
      split.action = resolved.created ? 'create' : 'merge';
    }
    split.to = to;
    if (!deletedOnly) planned.set(normalized, to);
    await moveMerchant(em, { carried, from: merchant, members, owner, rules, tenantKey, to });
  }

  const retired = await unreferencedSharedMerchants(em, keys, scope.movedTenants, []);
  if (scope.apply) await retire(em, retired);
  return { retired, splits, tenantKey, unnamed };
}

/**
 * A household merchant created deleted, for a shared merchant only deleted rows of the household
 * name. The household's unique name covers live merchants only, so it never stands in the way of a
 * live one of that name.
 */
async function createDeletedCopy(em: EntityManager, tenantKey: number, name: string): Promise<number> {
  const displayName = name.trim().replace(/\s+/g, ' ').slice(0, 255);
  const created = await rows<{ key: number }>(em, sql`
    insert into transaction_merchant (created_at, updated_at, deleted_at, name, normalized_name, tenant_key)
    values (now(), now(), now(), ${displayName}, ${normalizeMerchantName(displayName)}, ${tenantKey})
    returning transaction_merchant_key as key`);
  const key = created[0]?.key;
  if (key === undefined) throw new Error('The deleted household merchant was not created');
  return key;
}

/** Rows moved per shared merchant: the household's transactions and templates (deleted too), its active members' live mappings and votes. */
async function countsOf(em: EntityManager, tenantKey: number, keys: number[], members: number[]) {
  const grouped = async (query: RawBuilder<unknown>) => new Map((await rows<{ count: number | string; key: number }>(em, query)).map((row) => [row.key, Number(row.count)]));
  const none = new Map<number, number>();
  return {
    mappings: members.length === 0 ? none : await grouped(sql`select transaction_merchant_key as key, count(*) as count from appuser_merchant_category where transaction_merchant_key = any(${keys}::int[]) and deleted_at is null and appuser_key = any(${members}::int[]) group by 1`),
    templates: await grouped(sql`select transaction_merchant_key as key, count(*) as count from transaction_template where tenant_key = ${tenantKey} and transaction_merchant_key = any(${keys}::int[]) group by 1`),
    transactions: await grouped(sql`select transaction_merchant_key as key, count(*) as count from "transaction" where tenant_key = ${tenantKey} and transaction_merchant_key = any(${keys}::int[]) group by 1`),
    votes: members.length === 0 ? none : await grouped(sql`select transaction_merchant_key as key, count(*) as count from transaction_category_stats where transaction_merchant_key = any(${keys}::int[]) and deleted_at is null and appuser_key = any(${members}::int[]) group by 1`),
  };
}

/**
 * The rule-suggestion dismissals of `members` for a merchant pattern, by shared merchant: a
 * dismissal stores only a hash of the merchant key and category, so each one is matched against
 * the categories the household may use.
 */
async function dismissalsOf(em: EntityManager, tenantKey: number, keys: number[], members: number[]): Promise<Map<number, { appuserKey: number; categoryKey: number }[]>> {
  const found = new Map<number, { appuserKey: number; categoryKey: number }[]>();
  if (members.length === 0) return found;
  const dismissals = await rows<{ appuser_key: number; fingerprint: string }>(em, sql`select appuser_key, fingerprint from rule_suggestion_dismissal where appuser_key = any(${members}::int[])`);
  if (dismissals.length === 0) return found;
  const byFingerprint = new Map<string, number[]>();
  for (const row of dismissals) byFingerprint.set(row.fingerprint, [...(byFingerprint.get(row.fingerprint) ?? []), row.appuser_key]);
  const categories = await rows<{ category_key: number }>(em, sql`select category_key from category where tenant_key = ${tenantKey} or tenant_key is null`);
  for (const key of keys) {
    for (const { category_key: categoryKey } of categories) {
      for (const appuserKey of byFingerprint.get(fingerprintOf('merchant', String(key), categoryKey)) ?? []) {
        found.set(key, [...(found.get(key) ?? []), { appuserKey, categoryKey }]);
      }
    }
  }
  return found;
}

/**
 * The households whose transactions, templates or rules (deleted ones too) name a shared merchant: a
 * live one with no household, or one of another household, deleted or not.
 */
async function householdsUsingSharedMerchants(em: EntityManager): Promise<number[]> {
  const fromRows = await rows<{ tenant_key: number }>(em, sql`
    select t.tenant_key from "transaction" t join transaction_merchant m on m.transaction_merchant_key = t.transaction_merchant_key
    where t.tenant_key is not null and ((m.tenant_key is null and m.deleted_at is null) or m.tenant_key <> t.tenant_key)
    union select tt.tenant_key from transaction_template tt join transaction_merchant m on m.transaction_merchant_key = tt.transaction_merchant_key
    where (m.tenant_key is null and m.deleted_at is null) or m.tenant_key <> tt.tenant_key`);
  const ruleMerchants = await ruleMerchantsOf(em, []);
  const named = [...new Set(ruleMerchants.flatMap((rule) => rule.merchantIds))];
  const owners = new Map((await rows<{ deleted: boolean; key: number; tenant_key: null | number }>(em, sql`
    select transaction_merchant_key as key, tenant_key, deleted_at is not null as deleted from transaction_merchant where transaction_merchant_key = any(${named}::int[])`)).map((row) => [row.key, row]));
  const isShared = (key: number, tenantKey: number) => {
    const merchant = owners.get(key);
    return merchant !== undefined && (merchant.tenant_key === null ? !merchant.deleted : merchant.tenant_key !== tenantKey);
  };
  const fromRules = ruleMerchants.filter((rule) => rule.merchantIds.some((key) => isShared(key, rule.tenantKey))).map((rule) => rule.tenantKey);
  return [...new Set([...fromRows.map((row) => row.tenant_key), ...fromRules])].sort((a, b) => a - b);
}

/** The households whose transactions, templates or rules (deleted ones too) name `merchantKey`. */
async function householdsNaming(em: EntityManager, merchantKey: number): Promise<number[]> {
  const fromRows = await rows<{ tenant_key: number }>(em, sql`
    select tenant_key from "transaction" where transaction_merchant_key = ${merchantKey} and tenant_key is not null
    union select tenant_key from transaction_template where transaction_merchant_key = ${merchantKey}`);
  const fromRules = (await ruleMerchantsOf(em, [])).filter((rule) => rule.merchantIds.includes(merchantKey)).map((rule) => rule.tenantKey);
  return [...new Set([...fromRows.map((row) => row.tenant_key), ...fromRules])];
}

/** The merchant keys of every rule's `set_merchant` actions (deleted rules too), per rule, leaving out the households in `excluded`. */
function merchantIdsOf(actions: unknown): number[] {
  if (!Array.isArray(actions)) return [];
  return (actions as Partial<RuleAction>[]).flatMap((action) => (action.type === 'set_merchant' && typeof action.merchantId === 'number' ? [action.merchantId] : []));
}

async function retire(em: EntityManager, keys: number[]): Promise<void> {
  if (keys.length === 0) return;
  await sql`update transaction_merchant set deleted_at = now(), updated_at = now() where transaction_merchant_key = any(${keys}::int[]) and tenant_key is null and deleted_at is null`.execute(sqlQuery(em));
}

async function rows<T>(em: EntityManager, query: RawBuilder<unknown>): Promise<T[]> {
  return (await query.execute(sqlQuery(em))).rows as T[];
}

async function ruleMerchantsOf(em: EntityManager, excluded: number[]): Promise<{ merchantIds: number[]; tenantKey: number }[]> {
  const found = await rows<{ actions: unknown; tenant_key: number }>(em, sql`
    select actions, tenant_key from rule where actions::text like '%set_merchant%' and not (tenant_key = any(${excluded}::int[]))`);
  return found.map((rule) => ({ merchantIds: merchantIdsOf(rule.actions), tenantKey: rule.tenant_key }));
}

/**
 * The live shared merchants among `keys` (all of them when null) that no transaction, template or
 * rule names, deleted ones included, counting those of the households in `moved` as already moved.
 * `skip` is left out.
 */
async function unreferencedSharedMerchants(em: EntityManager, keys: null | number[], moved: number[], skip: number[]): Promise<number[]> {
  const ruleReferences = [...new Set((await ruleMerchantsOf(em, moved)).flatMap((rule) => rule.merchantIds))];
  const found = await rows<{ key: number }>(em, sql`
    select m.transaction_merchant_key as key from transaction_merchant m
    where m.tenant_key is null and m.deleted_at is null
      ${keys === null ? sql`` : sql`and m.transaction_merchant_key = any(${keys}::int[])`}
      and not (m.transaction_merchant_key = any(${skip}::int[]))
      and not (m.transaction_merchant_key = any(${ruleReferences}::int[]))
      and not exists (select 1 from "transaction" t where t.transaction_merchant_key = m.transaction_merchant_key and (t.tenant_key is null or not (t.tenant_key = any(${moved}::int[]))))
      and not exists (select 1 from transaction_template tt where tt.transaction_merchant_key = m.transaction_merchant_key and not (tt.tenant_key = any(${moved}::int[])))
    order by m.transaction_merchant_key`);
  return found.map((row) => row.key);
}

/**
 * A failure as the report prints it. A database error by its reason only (SQLSTATE and constraint):
 * its message can quote a row, and a merchant's name is another household's payee.
 */
function errorText(error: unknown): string {
  if (!(error instanceof Error)) return 'Unknown error';
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  if (typeof code === 'string') return `${error.name} (SQLSTATE ${code}${typeof constraint === 'string' ? `, ${constraint}` : ''})`;
  return `${error.name}: ${error.message}`.slice(0, 300);
}
