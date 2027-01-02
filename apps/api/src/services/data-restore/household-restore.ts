import { randomUUID } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/postgresql';
import { currencyDecimals } from '@wondermoney/shared';
import { type Kysely, sql } from 'kysely';

import { ADVISORY_LOCK_NAMESPACE } from '@app/database/advisory-locks';
import type { TenantContext } from '@app/database/filters/tenant-filter';
import { roundHalfEven, type SqlDatabase, sqlQuery } from '@app/database/sql';
import { SupportedLanguages } from '@entity/Appuser';
import { ExchangeRateOverrideAuditAction } from '@entity/ExchangeRateOverrideAuditLog';
import { BankWait, FxStatus, ManualTransferRole } from '@entity/Transaction';
import { settleRestoredGoalCounting } from '@service/budget/budget-goals.service';
import { classifyWalletInput } from '@service/crypto-wallet/address';
import { FX_STALE_AFTER_DAYS } from '@service/currency/exchange-rate';
import { buildInstallmentSchedule } from '@service/installment/installment-schedule';
import { drawableDecimals } from '@service/installment/installment-split';
import { namesAMerchant, ruleActionsSchema, ruleConditionsSchema } from '@service/rules/rule-schema';
import { accumulateChain, type ChainRow, isSettledStatusName, NOT_COUNTED, openingFromTail } from '@service/transaction/balance-chain.service';
import { isAmountAtRate } from '@service/transaction/foreign-settlement.service';
import { normalizeMerchantName } from '@service/transaction/merchant-normalization';
import { recordTransferMatchingAfterAudienceChange } from '@service/transaction/transfer-audience.service';

import { type AssetRef, type DataFileName, type DataRows, isinsDiffer } from './restore-format';
import { type ParsedExport, RestoreError } from './restore-reader';

/**
 * Writes a checked export (`restore-reader.ts`) into one household, all or nothing.
 *
 * ## Where it writes
 *
 * Only into `target.tenantKey`, and only while that household holds no accounts, portfolios,
 * budgets, goals or loans: a restore never merges. Everything happens in one database
 * transaction, under an advisory lock on the household, so two restores cannot both pass the
 * emptiness check, and a failure at any row (a constraint, a lost connection) leaves the household
 * exactly as empty as it was. Every row written carries the target household (and, where a table
 * has one, the restoring member); lookups of rows already there are scoped to it too. Shared
 * reference data (currencies, transaction types, the asset catalogue and the system categories) is
 * only read. In particular a
 * restore never adds to the asset catalogue from the file: the catalogue is shared by every
 * household, so a crafted export could otherwise plant assets all of them see. Only the market-data lookup ({@link RestoreDeps.resolveAsset}) may add an asset,
 * from the provider's own data.
 *
 * ## How rows map
 *
 * - Export ids become new database keys; references follow them.
 * - Every member of the export becomes the restoring member: a restore loads one person's view of
 *   their household, and the partner, if any, is not part of the new one. A transaction categorised
 *   by both keeps the restoring member's own category.
 * - Currencies by ISO code (an unknown one stops the restore), transaction types and statuses by
 *   name, account types by name and institutions and brokers by name when this server knows them.
 * - Assets by symbol, then ISIN (one ISIN can have several listings). A symbol whose ISIN here is
 *   another one names another security, so it is no match; missing ones are looked up in market data before the transaction
 *   ({@link RestoreDeps.resolveAsset}), in a dry run too, so the check shows what a restore will
 *   do. The trades of an asset still unknown are left out and listed (`assets_left_out`); the
 *   portfolio itself is restored.
 * - System categories by name (and parent's name), else created as the household's own.
 * - Tags, merchants and category settings reuse a matching row the household already has. A
 *   merchant an older export marks as having no household (`global`) is matched the same way:
 *   every merchant restored is the household's own.
 * - Expense groups come back with their people: a person of the household becomes the restoring
 *   member, anyone else keeps their name and email; shared expenses keep their per-person split
 *   lines, and settlements stay linked to their transaction when the export holds it.
 * - Formerly bank-linked accounts come back as manual accounts with their full history; no
 *   connection or credential is restored, and the summary lists them for reconnecting. A manual
 *   account's balance is its opening balance plus its rows, while a synced one's opening balance is
 *   what the bank said when it was linked, whatever rows came with it: so theirs is worked out again
 *   as the one their rows add up from to the exported balance. A manual account keeps its own.
 * - The member's preferences (currency, language, email notifications) and account order are applied,
 *   and so is their app preferences document (home layout, onboarding goals, AI and preview switches),
 *   but only the exporter's own: another member's row never reaches anyone. An export without one
 *   leaves the restoring member's document as it is.
 * - Installment plans come back on their card with the schedule as exported, and each posted
 *   transaction pays the installment it paid; a transaction unlinked from a plan by hand stays
 *   unlinked from it. A schedule that is not whole is drawn again from the
 *   plan and the card's restored cycle, as editing the plan in the app would.
 * - The household's exchange-rate overrides are written as the restoring member's, each with its
 *   audit entry as when it is added in the app; price overrides go on the catalogue's asset (found
 *   as for trades) and only in that asset's currency, else they are left out and listed
 *   (`price_overrides_skipped`). An override the household already has for the same day wins.
 *
 * Balances are written as exported. The member-currency columns are derived for accounts in the
 * member's own currency and left for the FX re-conversion job ({@link RestoreOutcome}) otherwise.
 * What the app rebuilds after an override change is queued by the caller from the outcome: a
 * re-conversion of every restored exchange-rate pair, and a full snapshot rebuild of every restored
 * portfolio (which covers every price override's day).
 *
 * Transfer pairs are written as exported. Accounts other members saw apart are now all the restoring
 * member's, so the restore records transfer matching over the household in its own transaction
 * (`recordTransferMatchingAfterAudienceChange`), which the `transfer.match` worker runs once it commits.
 */
export interface RestoreDeps {
  now?: () => Date;
  /**
   * Find `asset` in market data (adding the provider's record of it to the catalogue), returning its
   * `financial_asset` key, or null when market data does not know it. Called before the transaction,
   * on a dry run as on a real restore.
   */
  resolveAsset?: (asset: AssetRef) => Promise<null | number>;
}

export interface RestoreOutcome {
  /** The currency pairs of the restored exchange-rate overrides, each to re-convert as after an override change. */
  fxOverridePairs: { fromCurrency: string; toCurrency: string }[];
  /** Whether an account is in a currency other than the member's, for the FX re-conversion job. */
  hasForeignCurrencyAccounts: boolean;
  /** The restored portfolios' keys, for snapshot rebuilds. */
  portfolioKeys: number[];
  summary: RestoreSummary;
}

export interface RestoreSummary {
  /** Rows restored (or, in a dry run, that would be), per data file. */
  counts: Partial<Record<DataFileName, number>>;
  warnings: RestoreWarning[];
}

export interface RestoreWarning {
  code: RestoreWarningCode;
  count: number;
  /** A few of the names concerned (account names, symbols...), for the person to recognise. */
  values: string[];
}

export type RestoreWarningCode =
  /** Assets neither this server nor its market data knows: their portfolio transactions are left out. */
  | 'assets_left_out'
  /** Accounts that were linked to a bank: they come back as manual accounts, to reconnect. */
  | 'bank_linked_accounts'
  /** System categories this server does not have: restored as the household's own. */
  | 'categories_created'
  /** The member's currency changes to the export's. */
  | 'currency_changed'
  /** The export held another member; their rows now belong to the restoring member. */
  | 'members_merged'
  /** Manual prices for a security this server does not know, or knows in another currency: not restored. */
  | 'price_overrides_skipped'
  /** Rules that do not fit this server's rule format, or name rows the export left out: not restored. */
  | 'rules_skipped'
  | 'unknown_account_types'
  | 'unknown_brokers'
  | 'unknown_institutions';

type Db = Kysely<SqlDatabase>;
type Row = Record<string, unknown>;

const BATCH = 500;
/** The export format's minor version from which `bankLinked` and `bankSynced` can be taken at their word. */
const BANK_FLAGS_CORRECTED_MINOR = 19;
/** The export format's minor version from which a transaction says how its amounts were converted. */
const FX_STATUS_MINOR = 21;
const MAX_WARNING_VALUES = 10;
/** Every account language. An older export carries EN or PT; one this server cannot hold keeps the member's own. */
const LANGUAGES = new Set<string>(Object.values(SupportedLanguages));

class DryRunRollback extends Error {
  constructor(readonly outcome: RestoreOutcome) {
    super('dry run');
  }
}

/**
 * Restore `parsed` into `target`. With `dryRun` everything is written and then rolled back, so the
 * summary is what a real restore would do, constraint checks included. Throws `RestoreError`
 * `household_not_empty` when the household has data, `unknown_currency` or `unknown_type` when the
 * export names reference data this server does not have.
 */
export async function restoreHousehold(em: EntityManager, target: TenantContext, parsed: ParsedExport, options: { deps?: RestoreDeps; dryRun: boolean }): Promise<RestoreOutcome> {
  const deps = options.deps ?? {};
  const catalogued = await catalogueAssets(sqlQuery(em), parsed.rows, deps);
  try {
    return await em.transactional(async (tx) => {
      const db = sqlQuery(tx);
      await sql`select pg_advisory_xact_lock(${ADVISORY_LOCK_NAMESPACE.HOUSEHOLD_RESTORE}, ${target.tenantKey})`.execute(db);
      await assertHouseholdEmpty(db, target.tenantKey);
      const restore = new HouseholdRestore(db, target, parsed, deps, catalogued, options.dryRun);
      const outcome = await restore.run();
      if (options.dryRun) throw new DryRunRollback(outcome);
      // Every restored account is now the restoring member's and none keeps its shares: a change of
      // who sees each of them, so the household's transfers are matched again once this commits.
      await recordTransferMatchingAfterAudienceChange(tx, { tenantKey: target.tenantKey });
      await settleRestoredGoalCounting(tx, { ...restore.goalCounting, tenantKey: target.tenantKey });
      return outcome;
    });
  } catch (error) {
    if (error instanceof DryRunRollback) return error.outcome;
    throw error;
  }
}

/** Whether the household holds any account, portfolio, budget, goal, loan or manual asset. */
export async function isHouseholdEmpty(em: EntityManager, tenantKey: number): Promise<boolean> {
  return !(await householdHasData(sqlQuery(em), tenantKey));
}

async function assertHouseholdEmpty(db: Db, tenantKey: number): Promise<void> {
  if (await householdHasData(db, tenantKey)) throw new RestoreError('household_not_empty', 'The household already has data');
}

async function householdHasData(db: Db, tenantKey: number): Promise<boolean> {
  const { rows } = await sql<{ busy: boolean }>`
    select (exists(select 1 from account where tenant_key = ${tenantKey} and deleted_at is null)
      or exists(select 1 from portfolio where tenant_key = ${tenantKey} and deleted_at is null)
      or exists(select 1 from budget where tenant_key = ${tenantKey} and deleted_at is null)
      or exists(select 1 from goal where tenant_key = ${tenantKey} and deleted_at is null)
      or exists(select 1 from loan where tenant_key = ${tenantKey} and deleted_at is null)
      or exists(select 1 from manual_asset where tenant_key = ${tenantKey} and deleted_at is null)) as busy`.execute(db);
  return rows[0]?.busy === true;
}

const assetKey = (asset: AssetRef) => `${asset.symbol}\u0000${asset.isin ?? ''}`;

/** Assets of the export the catalogue knows by symbol (with no other ISIN), else by ISIN, keyed by {@link assetKey}. */
async function findAssets(db: Db, assets: AssetRef[]): Promise<Map<string, number>> {
  const found = new Map<string, number>();
  if (assets.length === 0) return found;
  const isins = [...new Set(assets.map((asset) => asset.isin).filter((isin): isin is string => isin !== null))];
  const symbols = [...new Set(assets.map((asset) => asset.symbol))];
  const { rows } = await sql<{ financial_asset_key: number; isin: null | string; symbol: string }>`
    select financial_asset_key, isin, symbol from financial_asset
    where deleted_at is null and (isin = any(${isins}) or symbol = any(${symbols})) order by financial_asset_key`.execute(db);
  const byIsin = new Map<string, number>();
  const bySymbol = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    if (row.isin && !byIsin.has(row.isin)) byIsin.set(row.isin, row.financial_asset_key);
    if (!bySymbol.has(row.symbol)) bySymbol.set(row.symbol, row);
  }
  for (const asset of assets) {
    const listing = bySymbol.get(asset.symbol);
    const key = listing && !isinsDiffer(listing.isin, asset.isin) ? listing.financial_asset_key : asset.isin ? byIsin.get(asset.isin) : undefined;
    if (key !== undefined) found.set(assetKey(asset), key);
  }
  return found;
}

/** The assets the export names: those traded, then those only priced by hand. */
function uniqueAssets(rows: DataRows): AssetRef[] {
  const assets = new Map<string, AssetRef>();
  for (const row of rows['portfolio-transactions']) assets.set(assetKey(row.asset), row.asset);
  for (const row of rows['price-overrides']) if (!assets.has(assetKey(row.asset))) assets.set(assetKey(row.asset), row.asset);
  return [...assets.values()];
}

/** Ask the catalogue for every asset this server does not have yet. Outside the transaction: the catalogue is shared. */
async function catalogueAssets(db: Db, rows: DataRows, deps: RestoreDeps): Promise<Map<string, number>> {
  const assets = uniqueAssets(rows);
  const known = await findAssets(db, assets);
  if (!deps.resolveAsset) return known;
  for (const asset of assets) {
    if (known.has(assetKey(asset))) continue;
    const key = await deps.resolveAsset(asset).catch(() => null);
    if (key !== null) known.set(assetKey(asset), key);
  }
  return known;
}

/** Export ids to new keys, for one file. */
class Keys {
  private readonly map = new Map<number, number>();

  get(id: null | number | undefined): null | number {
    return id === null || id === undefined ? null : (this.map.get(id) ?? null);
  }

  has(id: number): boolean {
    return this.map.has(id);
  }

  require(id: number): number {
    const key = this.map.get(id);
    if (key === undefined) throw new Error(`Missing restored key for export id ${id}`);
    return key;
  }

  set(id: number, key: number): void {
    this.map.set(id, key);
  }
}

class Warnings {
  private readonly byCode = new Map<RestoreWarningCode, { count: number; values: Set<string> }>();

  add(code: RestoreWarningCode, value?: null | string, count = 1): void {
    const entry = this.byCode.get(code) ?? { count: 0, values: new Set<string>() };
    entry.count += count;
    if (value && entry.values.size < MAX_WARNING_VALUES) entry.values.add(value);
    this.byCode.set(code, entry);
  }

  list(): RestoreWarning[] {
    return [...this.byCode.entries()].map(([code, { count, values }]) => ({ code, count, values: [...values] })).sort((a, b) => a.code.localeCompare(b.code));
  }
}

class HouseholdRestore {
  /** The household budgets written, and the one of them the file says counts goals, for `settleRestoredGoalCounting`. */
  readonly goalCounting: { chosen: null | number; restored: number[] } = { chosen: null, restored: [] };
  private readonly accounts = new Keys();
  private readonly budgets = new Keys();
  private readonly categories = new Keys();
  private readonly counts: Partial<Record<DataFileName, number>> = {};
  private currencies = new Map<string, number>();
  private readonly goals = new Keys();
  private readonly groupMembers = new Keys();
  private readonly groups = new Keys();
  private readonly loans = new Keys();
  private readonly manualAssets = new Keys();
  private memberCurrency: null | string = null;
  private readonly merchants = new Keys();
  private readonly now: Date;
  private readonly plans = new Keys();
  private readonly portfolios = new Keys();
  private readonly rows: DataRows;
  private readonly series = new Keys();
  private readonly tags = new Keys();
  private readonly transactions = new Keys();
  private readonly walletAddresses = new Keys();
  private readonly warnings = new Warnings();

  private get formatMinor(): number {
    return Number(this.parsed.manifest.formatVersion.split('.')[1]);
  }

  constructor(
    private readonly db: Db,
    private readonly target: TenantContext,
    private readonly parsed: ParsedExport,
    deps: RestoreDeps,
    private readonly catalogued: Map<string, number>,
    private readonly dryRun: boolean,
  ) {
    this.rows = parsed.rows;
    this.now = deps.now?.() ?? new Date();
  }

  async run(): Promise<RestoreOutcome> {
    await this.resolveCurrencies();
    await this.preferences();
    await this.accountRows();
    await this.creditCards();
    await this.categoryRows();
    await this.categorySettings();
    await this.merchantRows();
    await this.merchantCategories();
    await this.tagRows();
    await this.manualAssetRows();
    await this.loanRows();
    await this.goalRows();
    await this.portfolioRows();
    await this.installmentPlans();
    await this.transactionRows();
    await this.transactionCategories();
    await this.expenseGroups();
    await this.transactionSplits();
    await this.expenseGroupActivity();
    await this.transactionMatchDismissals();
    await this.transactionReimbursements();
    await this.transactionTags();
    await this.ruleRows();
    await this.recurring();
    await this.budgetRows();
    await this.goalChildren();
    await this.loanChildren();
    await this.portfolioTransactions();
    await this.priceOverrides();
    const fxOverridePairs = await this.exchangeRateOverrides();
    await this.estimatedAmounts();
    await this.watchlist();

    const others = this.rows.members.filter((member) => member.id !== this.parsed.manifest.exportedBy.memberId);
    if (others.length > 0) this.warnings.add('members_merged', null, others.length);
    const portfolioKeys = this.rows.portfolios.map((row) => this.portfolios.get(row.id)).filter((key): key is number => key !== null);
    const hasForeignCurrencyAccounts = this.rows.accounts.some((row) => row.currency !== this.memberCurrency);
    return { fxOverridePairs, hasForeignCurrencyAccounts, portfolioKeys, summary: { counts: this.counts, warnings: this.warnings.list() } };
  }

  private count(file: DataFileName, rows: number): void {
    this.counts[file] = (this.counts[file] ?? 0) + rows;
  }

  private currency(code: null | string): null | number {
    return code === null ? null : (this.currencies.get(code) ?? null);
  }

  private stamp(createdAt?: null | string): { created_at: Date | string; updated_at: Date } {
    return { created_at: createdAt ?? this.now, updated_at: this.now };
  }

  /** The restoring member for any member reference, null for none. */
  private member(id: null | number): null | number {
    return id === null ? null : this.target.appuserKey;
  }

  // --- reference data ---

  private async resolveCurrencies(): Promise<void> {
    const codes = new Set<string>();
    const add = (code: null | string | undefined) => {
      if (code) codes.add(code);
    };
    const { rows } = this;
    add(this.ownPreferences()?.currency);
    for (const row of rows.accounts) add(row.currency);
    for (const row of rows.transactions) [row.originalCurrency, row.settlementCurrency, row.userCurrency].forEach(add);
    for (const row of rows['recurring-series']) add(row.currency);
    for (const row of rows['recurring-occurrences']) add(row.currency);
    for (const row of rows.budgets) add(row.currency);
    for (const row of rows.goals) add(row.currency);
    for (const row of rows['goal-activities']) add(row.currency);
    for (const row of rows['goal-transaction-fundings']) add(row.currency);
    for (const row of rows.loans) add(row.currency);
    for (const row of rows['manual-assets']) add(row.currency);
    for (const row of rows.portfolios) add(row.currency);
    for (const row of rows['portfolio-transactions']) [row.feeCurrency, row.originalCurrency, row.settlementCurrency].forEach(add);
    for (const row of rows['exchange-rate-overrides']) [row.fromCurrency, row.toCurrency].forEach(add);
    for (const row of rows['expense-groups']) add(row.currency);
    for (const row of rows['expense-group-settlements']) add(row.currency);
    const known = await lookup(this.db, sql`select currency_key as k, code as name from currency where code = any(${[...codes]})`);
    const missing = [...codes].filter((code) => !known.has(code)).sort();
    if (missing.length > 0) throw new RestoreError('unknown_currency', `Unknown currencies: ${missing.join(', ')}`, { values: missing });
    this.currencies = known;
  }

  private async typeKeys(table: 'financial_transaction_type' | 'transaction_status' | 'transaction_type', names: (null | string)[]): Promise<Map<string, number>> {
    const wanted = [...new Set(names.filter((value): value is string => value !== null))];
    const key = `${table}_key`;
    const known = await lookup(this.db, sql`select ${sql.ref(key)} as k, name from ${sql.table(table)} where name = any(${wanted})`);
    const missing = wanted.filter((name) => !known.has(name)).sort();
    if (missing.length > 0) throw new RestoreError('unknown_type', `Unknown ${table.replaceAll('_', ' ')}s: ${missing.join(', ')}`, { field: table, values: missing });
    return known;
  }

  // --- the member ---

  /**
   * The exporter's own preferences row. Another member's row, in an edited or partial export, is
   * never applied to the restoring member: without the exporter's own, their settings stay as they are.
   */
  private ownPreferences(): DataRows['preferences'][number] | undefined {
    return this.rows.preferences.find((row) => row.memberId === this.parsed.manifest.exportedBy.memberId);
  }

  private async preferences(): Promise<void> {
    const preferences = this.ownPreferences();
    const { rows } = await sql<{ code: null | string }>`
      select c.code from appuser au left join currency c on c.currency_key = au.currency_key where au.appuser_key = ${this.target.appuserKey}`.execute(this.db);
    this.memberCurrency = rows[0]?.code ?? null;
    if (!preferences) return;
    const currencyKey = this.currency(preferences.currency);
    const language = preferences.language?.toUpperCase() ?? null;
    if (currencyKey !== null && preferences.currency !== this.memberCurrency) {
      this.warnings.add('currency_changed', preferences.currency);
      this.memberCurrency = preferences.currency;
    }
    // The app preferences document is personal: only the exporter's own, and only onto the restoring member.
    const document = preferences.memberId === this.parsed.manifest.exportedBy.memberId ? (preferences.appPreferences ?? null) : null;
    // The reader already parsed it with `userPreferencesSchema` (`restore-format.ts`), which reports
    // a bad value with its file and row; parsing again here could only throw a bare ZodError.
    const stored = document === null ? null : JSON.stringify(document);
    if (preferences.homeProgress && preferences.memberId === this.parsed.manifest.exportedBy.memberId) {
      await sql`update appuser_tenant set home_progress = ${JSON.stringify(preferences.homeProgress)}::jsonb
        where tenant_key = ${this.target.tenantKey} and appuser_key = ${this.target.appuserKey}
        and record_active and deleted_at is null`.execute(this.db);
      if (preferences.weeklyReviews?.length) {
        await sql`insert into weekly_spending_review
          (ref, appuser_tenant_key, week_start, skipped_at, reopened_at, finished_at, revision)
          select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
              m.appuser_tenant_key, r."weekStart", r."skippedAt", r."reopenedAt", r."finishedAt", 1
          from appuser_tenant m cross join jsonb_to_recordset(${JSON.stringify(preferences.weeklyReviews)}::jsonb)
            as r("weekStart" text, "skippedAt" timestamptz, "reopenedAt" timestamptz, "finishedAt" timestamptz)
          where m.tenant_key = ${this.target.tenantKey} and m.appuser_key = ${this.target.appuserKey}
            and m.record_active and m.deleted_at is null
          on conflict (appuser_tenant_key, week_start) do nothing`.execute(this.db);
      }
    }
    const flags = preferences.emailNotifications;
    // Turning tips to get started off forgets the last day of use, as in the settings (`services/user/last-used.ts`).
    await sql`
      update appuser set currency_key = coalesce(${currencyKey}, currency_key), language = coalesce(${language && LANGUAGES.has(language) ? language : null}, language),
        preferences = coalesce(${stored}::jsonb, preferences),
        last_used_on = case when ${flags.growthEmails === false} then null else last_used_on end, updated_at = ${this.now}
      where appuser_key = ${this.target.appuserKey}`.execute(this.db);
    const values = {
      account_recovery_enabled: flags.accountRecovery ?? true,
      bank_sync_alerts_enabled: flags.bankSyncAlerts ?? true,
      budget_alerts_enabled: flags.budgetAlerts ?? true,
      credit_card_due_reminders_enabled: flags.creditCardDueReminders ?? true,
      growth_emails_enabled: flags.growthEmails ?? true,
      import_reminders_enabled: flags.importReminders ?? true,
      monthly_story_enabled: flags.monthlyStory ?? true,
      weekly_insights_enabled: flags.weeklyInsights ?? true,
    };
    await this.db.insertInto('email_notification_preference')
      .values({ appuser_key: this.target.appuserKey, ...values, ...this.stamp() })
      .onConflict((conflict) => conflict.column('appuser_key').doUpdateSet({ ...values, deleted_at: null, updated_at: this.now }))
      .execute();
    this.count('preferences', 1);
  }

  // --- accounts, categories, merchants, tags ---

  private async accountRows(): Promise<void> {
    const list = this.rows.accounts;
    const types = await lookup(this.db, sql`select account_type_key as k, description as name from account_type where description = any(${list.map((row) => row.type).filter(Boolean)})`);
    const institutions = await lookup(this.db, sql`
      select account_financial_institution_key as k, name from account_financial_institution
      where deleted_at is null and name = any(${list.map((row) => row.institution).filter(Boolean)}) order by account_financial_institution_key`);
    const { linked, reopened } = this.bankAccounts();
    const keys = await allocateKeys(this.db, 'account', 'account_key', list.length);
    const values = list.map((row, index) => {
      const key = keyAt(keys, index);
      this.accounts.set(row.id, key);
      if (row.type && !types.has(row.type)) this.warnings.add('unknown_account_types', row.type);
      if (row.institution && !institutions.has(row.institution)) this.warnings.add('unknown_institutions', row.institution);
      const opening = reopened.get(row.id) ?? null;
      if (linked.has(row.id)) this.warnings.add('bank_linked_accounts', row.name);
      const own = row.currency === this.memberCurrency;
      return {
        account_financial_institution_key: row.institution ? (institutions.get(row.institution) ?? null) : null,
        account_key: key,
        account_name: row.name,
        account_number: row.accountNumber,
        account_owner_appuser_key: this.target.appuserKey,
        account_type_key: row.type ? (types.get(row.type) ?? null) : null,
        // In the member's currency the converted balance is the balance; otherwise the FX job sets it.
        appuser_currency_balance: own ? row.balance : null,
        balance: row.balance,
        closed: row.closed,
        currency_key: this.currency(row.currency),
        fx_status: own ? null : 'missing',
        holder_name: row.holderName,
        is_joint: row.isJoint ?? false,
        is_private: row.isPrivate,
        opening_balance: opening ?? row.openingBalance,
        opening_balance_date: row.openingBalanceDate ?? (opening === null ? null : (row.createdAt ?? this.now)),
        // One worked out here is nobody's statement. No later than now: a file imported from here on is newer than it.
        opening_balance_stated_at: opening === null && row.openingBalance !== null && row.openingBalanceStatedAt ? new Date(Math.min(Date.parse(row.openingBalanceStatedAt), this.now.getTime())) : null,
        tenant_key: this.target.tenantKey,
        ...this.stamp(row.createdAt),
      };
    });
    await insertRows(this.db, 'account', values);
    // The member's own order of their account list.
    const positions = list.flatMap((row) => (row.position == null ? [] : [{ account_key: this.accounts.get(row.id), appuser_key: this.target.appuserKey, position: row.position, ...this.stamp() }]));
    await insertRows(this.db, 'appuser_account_position', positions);
    // A split account (1.13): every member of the export is the restoring member now, so it is wholly theirs.
    const ownership = list.flatMap((row) => ((row.ownership ?? []).some((share) => share.basisPoints > 0)
      ? [{ account_key: this.accounts.get(row.id), appuser_key: this.target.appuserKey, basis_points: 10_000, tenant_key: this.target.tenantKey, ...this.stamp() }]
      : []));
    await insertRows(this.db, 'account_ownership', ownership);
    this.count('accounts', values.length);
  }

  /**
   * The accounts whose opening balance a restore works out again, by export id, and which of them to
   * list for reconnecting. From 1.19 on, those the export says were linked to a bank.
   *
   * An older export says a SimpleFIN account was not linked, and marks both the rows the bank sent
   * and those imported from a statement file as `bankSynced`. For an account with such rows:
   *
   * - one the bank named the merchant of (1.17), or that is not booked, was sent by a sync, as an
   *   import writes neither: the account was linked;
   * - otherwise the opening balance's date tells a manual account. The app dates it by its own
   *   clock, to the millisecond, and SimpleFIN by its `balance-date`, in whole seconds: a fraction
   *   of a second means manual, and the account keeps its opening balance;
   * - otherwise nothing tells (a person may have typed the date, a whole day). The opening balance
   *   is worked out, so the balance the person sees survives a recalculation either way, but the
   *   account is not listed for reconnecting: it may never have had a bank.
   */
  private bankAccounts(): { linked: Set<number>; reopened: Map<number, null | string> } {
    const linked = new Set(this.rows.accounts.filter((row) => row.bankLinked).map((row) => row.id));
    const reopening = new Set(linked);
    if (this.formatMinor < BANK_FLAGS_CORRECTED_MINOR) {
      const manual = new Set(this.rows.accounts.filter((row) => row.openingBalanceDate !== null && new Date(row.openingBalanceDate).getUTCMilliseconds() !== 0).map((row) => row.id));
      for (const row of this.rows.transactions) {
        if (!row.bankSynced || row.accountId === null) continue;
        const sentByBank = row.bankMerchantName != null || (row.status !== null && !isSettledStatusName(row.status));
        if (sentByBank) linked.add(row.accountId);
        if (sentByBank || !manual.has(row.accountId)) reopening.add(row.accountId);
      }
    }
    for (const id of this.accountsThatWaited()) reopening.add(id);
    return { linked, reopened: this.openingsFromBalance(reopening) };
  }

  /** The accounts with entries still waiting for the bank in the export (1.29). Here they wait no more. */
  private accountsThatWaited(): Set<number> {
    return new Set(this.rows.transactions.flatMap((row) => (row.bankWait === BankWait.UNANSWERED && row.accountId !== null ? [row.accountId] : [])));
  }

  /**
   * The running balances, by export id, of the accounts whose entries waited: with those entries in
   * them, and ending on the account's exported balance, as removing the bank connection leaves them
   * (`endBankWaits`). Every other account keeps the ones it was exported with.
   */
  private balancesWithWaited(): Map<number, null | number> {
    const accountIds = this.accountsThatWaited();
    const openings = this.openingsFromBalance(accountIds);
    const balances = new Map<number, null | number>();
    for (const [accountId, rows] of this.chainsOf(accountIds)) {
      const opening = openings.get(accountId) ?? null;
      const ordered = rows.toSorted((a, b) => a.date.getTime() - b.date.getTime());
      if (opening !== null) accumulateChain(ordered, { appuserCurrencyBalance: null, balance: Number(opening) });
      for (const row of ordered) balances.set(row.id, row.balance ?? null);
    }
    return balances;
  }

  /**
   * The opening balance each of `accountIds` had if its restored balance chain
   * (`balance-chain.service.ts`) ends on its exported balance: that balance minus every row the
   * chain holds. Null for an account with no balance.
   */
  private openingsFromBalance(accountIds: ReadonlySet<number>): Map<number, null | string> {
    const chains = this.chainsOf(accountIds);
    return new Map(this.rows.accounts.filter((row) => accountIds.has(row.id)).map((row) => [
      row.id,
      row.balance === null ? null : String(openingFromTail(chains.get(row.id) ?? [], { appuserCurrencyBalance: null, balance: Number(row.balance) }).balance),
    ]));
  }

  /** The rows of each account's restored balance chain, in the export's order. */
  private chainsOf(accountIds: ReadonlySet<number>): Map<number, (ChainRow & { date: Date; id: number })[]> {
    const chains = new Map<number, (ChainRow & { date: Date; id: number })[]>([...accountIds].map((id) => [id, []]));
    const currencyOf = new Map(this.rows.accounts.map((row) => [row.id, row.currency]));
    const currency = (code: null | string | undefined) => {
      const currencyKey = code == null ? null : this.currency(code);
      return currencyKey === null ? undefined : { currencyKey };
    };
    for (const row of this.rows.transactions) {
      if (row.accountId === null || row.date === null || !isSettledStatusName(row.status ?? undefined)) continue;
      // These accounts' balance is the bank's, so a row in another currency counts as a bank's does:
      // what it cost in the account's currency, which is also what recalculating settles it at.
      chains.get(row.accountId)?.push({
        accountKey: { currencyKey: currency(currencyOf.get(row.accountId)) },
        appuserCurrencyKey: currency(row.userCurrency),
        appuserSettlementAmount: row.userAmount === null ? null : Number(row.userAmount),
        bankMerchantName: row.bankMerchantName ?? '',
        date: new Date(row.date),
        fxStatus: row.userAmount === null ? FxStatus.MISSING : null,
        id: row.id,
        settlementAmount: Number(row.settlementAmount ?? 0),
        settlementCurrencyKey: currency(row.settlementCurrency),
      });
    }
    return chains;
  }

  /** Card settings, on the restored card. Every account is new, so none has settings yet. */
  private async categoryRows(): Promise<void> {
    const system = (await sql<{ k: number; name: string; parent: null | string }>`
      select c.category_key as k, c.name, p.name as parent from category c left join category p on p.category_key = c.parent_category_category_key
      where c.tenant_key is null and c.is_system_category and c.deleted_at is null order by c.category_key`.execute(this.db)).rows;
    const own = (await sql<{ k: number; name: string; parent_key: null | number }>`
      select category_key as k, name, parent_category_category_key as parent_key from category
      where tenant_key = ${this.target.tenantKey} and deleted_at is null and is_system_category = false order by category_key`.execute(this.db)).rows;
    const byId = new Map(this.rows.categories.map((row) => [row.id, row]));
    const parentName = (row: DataRows['categories'][number]) => (row.parentId === null ? null : (byId.get(row.parentId)?.name ?? null));

    // Decide parents before children: a household category matches an existing one by name under
    // the same parent. New ones are numbered in file order, then written parents first.
    const levels: (typeof this.rows.categories)[] = [];
    const decided = new Set<number>();
    const fresh = new Set<number>();
    let pending = [...this.rows.categories];
    while (pending.length > 0) {
      const ready = pending.filter((row) => row.parentId === null || decided.has(row.parentId));
      if (ready.length === 0) throw new RestoreError('invalid_data', 'data/categories.json has a parent loop', { field: 'parentId', file: 'data/categories.json' });
      const level: typeof ready = [];
      for (const row of ready) {
        decided.add(row.id);
        if (row.system) {
          const match = system.find((candidate) => candidate.name === row.name && candidate.parent === parentName(row)) ?? system.find((candidate) => candidate.name === row.name);
          if (match) {
            this.categories.set(row.id, match.k);
            continue;
          }
          this.warnings.add('categories_created', row.name);
        }
        const parentKey = row.parentId !== null && fresh.has(row.parentId) ? undefined : this.categories.get(row.parentId);
        const existing = parentKey === undefined ? undefined : own.find((candidate) => candidate.name === row.name && candidate.parent_key === parentKey);
        if (existing) this.categories.set(row.id, existing.k);
        else {
          fresh.add(row.id);
          level.push(row);
        }
      }
      levels.push(level);
      pending = pending.filter((row) => !decided.has(row.id));
    }
    const created = this.rows.categories.filter((row) => fresh.has(row.id));
    const keys = await allocateKeys(this.db, 'category', 'category_key', created.length);
    created.forEach((row, index) => { this.categories.set(row.id, keyAt(keys, index)); });
    for (const level of levels) {
      await insertRows(this.db, 'category', level.map((row) => ({
        bg_color: row.bgColor ?? '#f3f3f3',
        category_key: this.categories.get(row.id),
        counts_as_spending: row.countsAsSpending,
        icon: row.icon,
        is_default_budget_category: row.isDefaultBudgetCategory,
        is_system_category: false,
        name: row.name,
        parent_category_category_key: this.categories.get(row.parentId),
        recurrency: row.recurrency ?? 'MONTHLY',
        tenant_key: this.target.tenantKey,
        text_color: row.textColor ?? '#030303',
        ...this.stamp(),
      })));
    }
    this.count('categories', this.rows.categories.length);
  }

  private async categorySettings(): Promise<void> {
    const seen = new Map<number, boolean>();
    for (const row of this.rows['category-settings']) seen.set(this.categories.require(row.categoryId), row.countsAsSpending);
    for (const [categoryKey, countsAsSpending] of seen) {
      await this.db.insertInto('tenant_category_setting')
        .values({ category_key: categoryKey, counts_as_spending: countsAsSpending, tenant_key: this.target.tenantKey, ...this.stamp() })
        .onConflict((conflict) => conflict.columns(['tenant_key', 'category_key']).doUpdateSet({ counts_as_spending: countsAsSpending, deleted_at: null, updated_at: this.now }))
        .execute();
    }
    this.count('category-settings', seen.size);
  }

  private async creditCards(): Promise<void> {
    const values = this.rows['credit-cards'].map((row) => ({
      account_key: this.accounts.get(row.accountId),
      credit_limit: row.creditLimit,
      minimum_payment_percent: row.minimumPaymentPercent,
      payment_due_day: row.paymentDueDay,
      statement_close_day: row.statementCloseDay,
      tenant_key: this.target.tenantKey,
      ...this.stamp(),
    }));
    await insertRows(this.db, 'credit_card_detail', values);
    this.count('credit-cards', values.length);
  }

  private async merchantCategories(): Promise<void> {
    const values = this.rows['merchant-categories'].map((row) => ({
      appuser_key: this.target.appuserKey,
      category_key: this.categories.get(row.categoryId),
      source: row.source,
      transaction_merchant_key: this.merchants.get(row.merchantId),
      ...this.stamp(),
    }));
    let written = 0;
    for (let index = 0; index < values.length; index += BATCH) {
      const result = await this.db.insertInto('appuser_merchant_category').values(values.slice(index, index + BATCH))
        .onConflict((conflict) => conflict.columns(['appuser_key', 'transaction_merchant_key', 'category_key']).doNothing()).returning('appuser_merchant_category_key').execute();
      written += result.length;
    }
    this.count('merchant-categories', written);
  }

  private async merchantRows(): Promise<void> {
    const list = this.rows.merchants;
    // Only the household's own: an older export's merchant with no household (`global`) included.
    const own = await lookup(this.db, sql`select transaction_merchant_key as k, normalized_name as name from transaction_merchant where tenant_key = ${this.target.tenantKey} and deleted_at is null and normalized_name is not null order by transaction_merchant_key`);
    const planned = new Map<string, { ids: number[]; row: DataRows['merchants'][number] }>();
    for (const row of list) {
      const normalized = normalizeMerchantName(row.name);
      const existing = own.get(normalized);
      if (existing !== undefined) {
        this.merchants.set(row.id, existing);
        continue;
      }
      const entry = planned.get(normalized);
      if (entry) entry.ids.push(row.id);
      else planned.set(normalized, { ids: [row.id], row });
    }
    const keys = await allocateKeys(this.db, 'transaction_merchant', 'transaction_merchant_key', planned.size);
    const values = [...planned].map(([normalized, { ids, row }], index) => {
      const key = keyAt(keys, index);
      for (const id of ids) this.merchants.set(id, key);
      return { logo_url: row.logoUrl ?? null, name: row.name, normalized_name: normalized, tenant_key: this.target.tenantKey, transaction_merchant_key: key, website: row.website ?? null, ...this.stamp() };
    });
    await insertRows(this.db, 'transaction_merchant', values);
    this.count('merchants', list.length);
  }

  private async tagRows(): Promise<void> {
    const own = await lookup(this.db, sql`select tag_key as k, lower(name) as name from tag where tenant_key = ${this.target.tenantKey} and deleted_at is null`);
    const planned = new Map<string, { ids: number[]; row: DataRows['tags'][number] }>();
    for (const row of this.rows.tags) {
      const lower = row.name.toLowerCase();
      const existing = own.get(lower);
      if (existing !== undefined) {
        this.tags.set(row.id, existing);
        continue;
      }
      const entry = planned.get(lower);
      if (entry) entry.ids.push(row.id);
      else planned.set(lower, { ids: [row.id], row });
    }
    const keys = await allocateKeys(this.db, 'tag', 'tag_key', planned.size);
    const values = [...planned.values()].map(({ ids, row }, index) => {
      const key = keyAt(keys, index);
      for (const id of ids) this.tags.set(id, key);
      return { color: row.color, created_by_appuser_key: this.member(row.createdByMemberId), name: row.name, tag_key: key, tenant_key: this.target.tenantKey, ...this.stamp() };
    });
    await insertRows(this.db, 'tag', values);
    this.count('tags', this.rows.tags.length);
  }

  // --- loans, goals, portfolios (before the transactions that point at them) ---

  private async goalRows(): Promise<void> {
    const list = this.rows.goals;
    const keys = await allocateKeys(this.db, 'goal', 'goal_key', list.length);
    await insertRows(this.db, 'goal', list.map((row, index) => {
      const key = keyAt(keys, index);
      this.goals.set(row.id, key);
      return {
        annual_interest_rate_bps: row.annualInterestRateBps,
        appuser_key: this.target.appuserKey,
        archived_at: row.archivedAt,
        completed_at: row.completedAt,
        currency_key: this.currency(row.currency),
        current_balance: row.currentBalance,
        current_balance_entered_at: row.currentBalanceEnteredAt,
        current_balance_includes_until: row.currentBalanceIncludesUntil,
        description: row.description,
        extra_payment: row.extraPayment,
        goal_key: key,
        icon: row.icon,
        loan_key: this.loans.get(row.loanId),
        minimum_payment: row.minimumPayment,
        monthly_contribution_target: row.monthlyContributionTarget,
        name: row.name,
        priority: row.priority,
        status: row.status,
        target_amount: row.targetAmount,
        target_date: row.targetDate,
        tenant_key: this.target.tenantKey,
        type: row.type,
        ...this.stamp(row.createdAt),
      };
    }));
    this.count('goals', list.length);
  }

  private async loanRows(): Promise<void> {
    const list = this.rows.loans;
    const keys = await allocateKeys(this.db, 'loan', 'loan_key', list.length);
    await insertRows(this.db, 'loan', list.map((row, index) => {
      const key = keyAt(keys, index);
      this.loans.set(row.id, key);
      return {
        amortization_method: row.amortizationMethod,
        annual_interest_rate_bps: row.annualInterestRateBps,
        currency_key: this.currency(row.currency),
        first_payment_date: row.firstPaymentDate,
        include_in_net_worth: row.includeInNetWorth,
        loan_key: key,
        maturity_date: row.maturityDate,
        name: row.name,
        notes: row.notes,
        opening_balance_date: row.openingBalanceDate,
        opening_principal_balance: row.openingPrincipalBalance,
        original_principal: row.originalPrincipal,
        owner_appuser_key: this.target.appuserKey,
        payment_day_of_month: row.paymentDayOfMonth,
        payment_frequency: row.paymentFrequency,
        provider_name: row.providerName,
        rate_type: row.rateType,
        regular_payment_amount: row.regularPaymentAmount,
        secured_asset_key: this.manualAssets.get(row.securedAssetId),
        status: row.status,
        tenant_key: this.target.tenantKey,
        term_months: row.termMonths,
        type: row.type,
        ...this.stamp(),
      };
    }));
    this.count('loans', list.length);
  }

  /** Manual assets and their valuations. Every asset becomes the restoring member's; a private one stays private. */
  private async manualAssetRows(): Promise<void> {
    const list = this.rows['manual-assets'];
    const keys = await allocateKeys(this.db, 'manual_asset', 'manual_asset_key', list.length);
    await insertRows(this.db, 'manual_asset', list.map((row, index) => {
      const key = keyAt(keys, index);
      this.manualAssets.set(row.id, key);
      return {
        archived_at: row.archivedAt,
        currency_key: this.currency(row.currency),
        growth_annual_rate_percent: row.growthAnnualRatePercent,
        growth_start_date: row.growthStartDate,
        is_private: row.isPrivate,
        kind: row.kind,
        manual_asset_key: key,
        name: row.name,
        notes: row.notes,
        owner_appuser_key: this.target.appuserKey,
        purchase_date: row.purchaseDate,
        purchase_price: row.purchasePrice,
        tenant_key: this.target.tenantKey,
        ...this.stamp(row.createdAt),
      };
    }));
    this.count('manual-assets', list.length);

    const valuations = this.rows['manual-asset-valuations'].map((row) => ({
      manual_asset_key: this.manualAssets.get(row.manualAssetId),
      note: row.note,
      tenant_key: this.target.tenantKey,
      valuation_date: row.date,
      value: row.value,
      ...this.stamp(),
    }));
    await insertRows(this.db, 'manual_asset_valuation', valuations);
    this.count('manual-asset-valuations', valuations.length);
    await this.walletRows();
  }

  /**
   * A crypto wallet's addresses and tokens. Each address is checked again as a public one for its
   * chain: one that is not (an edited file could hold a private key) is left out with its tokens,
   * never written. Restored addresses sync again from the start.
   */
  private async portfolioRows(): Promise<void> {
    const list = this.rows.portfolios;
    const keys = await allocateKeys(this.db, 'portfolio', 'portfolio_key', list.length);
    await insertRows(this.db, 'portfolio', list.map((row, index) => {
      const key = keyAt(keys, index);
      this.portfolios.set(row.id, key);
      const linked = this.accounts.get(row.linkedAccountId);
      return {
        account_balance_mode: linked === null ? null : row.accountBalanceMode,
        benchmark_symbol: row.benchmarkSymbol,
        closed_at: row.closedAt,
        cost_basis_method: row.costBasisMethod,
        currency_key: this.currency(row.currency),
        description: row.description,
        excluded: row.excluded,
        favored: row.favored,
        linked_account_key: linked,
        name: row.name,
        portfolio_key: key,
        portfolio_owner_appuser_key: this.target.appuserKey,
        target_allocation: row.targetAllocation === null ? null : JSON.stringify(row.targetAllocation),
        tenant_key: this.target.tenantKey,
        ...this.stamp(row.createdAt),
      };
    }));
    this.count('portfolios', list.length);
  }

  private async walletRows(): Promise<void> {
    const addresses = this.rows['crypto-wallet-addresses'].flatMap((row) => {
      const asset = this.manualAssets.get(row.manualAssetId);
      const parsed = classifyWalletInput(row.chain, row.address);
      if (asset === null || !parsed.ok || parsed.kind !== row.kind) return [];
      return [{ address: parsed.address, asset, row }];
    });
    const keys = await allocateKeys(this.db, 'crypto_wallet_address', 'crypto_wallet_address_key', addresses.length);
    await insertRows(this.db, 'crypto_wallet_address', addresses.map(({ address, asset, row }, index) => {
      const key = keyAt(keys, index);
      this.walletAddresses.set(row.id, key);
      return { address, address_kind: row.kind, chain: row.chain, crypto_wallet_address_key: key, label: row.label, manual_asset_key: asset, sync_status: 'pending', tenant_key: this.target.tenantKey, ...this.stamp() };
    }));
    this.count('crypto-wallet-addresses', addresses.length);

    const assetOf = new Map(addresses.map(({ asset, row }) => [row.id, asset]));
    const seen = new Set<string>();
    const tokens = this.rows['crypto-wallet-tokens'].flatMap((row) => {
      const address = this.walletAddresses.get(row.addressId);
      const tokenRef = row.contractAddress ?? 'native';
      if (address === null || seen.has(`${address}:${tokenRef}`)) return [];
      seen.add(`${address}:${tokenRef}`);
      return [{
        crypto_wallet_address_key: address,
        decimals: row.decimals,
        manual_asset_key: assetOf.get(row.addressId),
        name: row.name,
        price_missing: false,
        raw_balance: row.balance,
        symbol: row.symbol,
        tenant_key: this.target.tenantKey,
        token_ref: tokenRef,
        tracked: row.tracked,
        ...this.stamp(),
      }];
    });
    await insertRows(this.db, 'crypto_wallet_token', tokens);
    this.count('crypto-wallet-tokens', tokens.length);
  }

  // --- installment plans (before the transactions that pay them) ---

  /**
   * Plans and their schedules. A schedule that holds every installment of its plan is written as
   * exported; otherwise it is drawn again from the plan and its card's cycle (`installment-schedule.ts`).
   */
  private async installmentPlans(): Promise<void> {
    const list = this.rows['installment-plans'];
    const keys = await allocateKeys(this.db, 'installment_plan', 'installment_plan_key', list.length);
    await insertRows(this.db, 'installment_plan', list.map((row, index) => {
      const key = keyAt(keys, index);
      this.plans.set(row.id, key);
      return {
        account_key: this.accounts.get(row.accountId),
        category_key: this.categories.get(row.categoryId),
        created_by_appuser_key: this.member(row.createdByMemberId),
        description: row.description,
        installment_count: row.installmentCount,
        installment_plan_key: key,
        purchase_date: row.purchaseDate,
        tenant_key: this.target.tenantKey,
        total_amount: row.totalAmount,
        ...this.stamp(row.createdAt),
      };
    }));
    this.count('installment-plans', list.length);

    const exported = new Map<number, DataRows['installments']>();
    for (const row of this.rows.installments) exported.set(row.planId, [...(exported.get(row.planId) ?? []), row]);
    const cycles = new Map(this.rows['credit-cards'].map((row) => [row.accountId, { paymentDueDay: row.paymentDueDay, statementCloseDay: row.statementCloseDay }]));
    const currencies = new Map(this.rows.accounts.map((row) => [row.id, row.currency]));
    const values = list.flatMap((plan) => {
      const total = Number(plan.totalAmount);
      const decimals = drawableDecimals(total, plan.installmentCount, currencyDecimals(currencies.get(plan.accountId) ?? ''));
      const schedule = exported.get(plan.id) ?? [];
      const rows = schedule.length === plan.installmentCount
        ? schedule.map((row) => ({ amount: row.amount, due_date: row.dueDate, installment_number: row.installmentNumber, scheduled_date: row.scheduledDate, statement_date: row.statementDate }))
        : buildInstallmentSchedule({ cycle: cycles.get(plan.accountId) ?? null, decimals, installmentCount: plan.installmentCount, purchaseDate: new Date(`${plan.purchaseDate}T00:00:00.000Z`), totalAmount: total })
          .map((row) => ({ amount: String(row.amount), due_date: calendarDay(row.dueDate), installment_number: row.installmentNumber, scheduled_date: calendarDay(row.scheduledDate), statement_date: calendarDay(row.statementDate) }));
      return rows.map((row) => ({ ...row, installment_plan_key: this.plans.get(plan.id), tenant_key: this.target.tenantKey, ...this.stamp() }));
    });
    await insertRows(this.db, 'installment', values);
    this.count('installments', values.length);
  }

  // --- transactions ---

  private async transactionCategories(): Promise<void> {
    // Each member categorises on their own; in a one-member household the restoring member's
    // category wins, and the other member's stands in only where the restoring member set none.
    const exporter = this.parsed.manifest.exportedBy.memberId;
    const byExporter = new Set(this.rows['transaction-categories'].filter((row) => row.memberId === exporter).map((row) => row.transactionId));
    const keep = this.rows['transaction-categories'].filter((row) => row.memberId === exporter || !byExporter.has(row.transactionId));
    const values = keep.map((row) => ({ appuser_key: this.target.appuserKey, category_key: this.categories.get(row.categoryId), source: row.source, transaction_key: this.transactions.get(row.transactionId), ...this.stamp() }));
    let written = 0;
    for (let index = 0; index < values.length; index += BATCH) {
      const result = await this.db.insertInto('appuser_transaction_category').values(values.slice(index, index + BATCH))
        .onConflict((conflict) => conflict.columns(['appuser_key', 'transaction_key', 'category_key']).doNothing()).returning('appuser_transaction_category_key').execute();
      written += result.length;
    }
    this.count('transaction-categories', written);
  }

  private async transactionRows(): Promise<void> {
    const list = this.rows.transactions;
    const types = await this.typeKeys('transaction_type', list.map((row) => row.type));
    const statuses = await this.typeKeys('transaction_status', list.map((row) => row.status));
    const accountCurrency = new Map(this.rows.accounts.map((row) => [row.id, row.currency]));
    const keys = await allocateKeys(this.db, 'transaction', 'transaction_key', list.length);
    list.forEach((row, index) => { this.transactions.set(row.id, keyAt(keys, index)); });
    // Never infer a generated entry from an ordinary or incomplete pair in an older archive.
    const byId = new Map(list.map((row) => [row.id, row]));
    const roles = new Map<number, ManualTransferRole>();
    for (const row of list) {
      if (row.manualTransferRole !== ManualTransferRole.OUTGOING || row.type !== 'TRANSFER_OUT' || !row.transferCounterpartId) continue;
      const incoming = byId.get(row.transferCounterpartId);
      if (incoming?.transferCounterpartId !== row.id || incoming.type !== 'TRANSFER_IN' ||
        !incoming.manualTransferRole || incoming.manualTransferRole === ManualTransferRole.OUTGOING ||
        incoming.accountId === row.accountId || incoming.accountId !== row.transferDestinationAccountId) continue;
      roles.set(row.id, row.manualTransferRole);
      roles.set(incoming.id, incoming.manualTransferRole);
    }
    const withWaited = this.balancesWithWaited();
    const values = list.map((row, index) => {
      const own = row.accountId !== null && accountCurrency.get(row.accountId) === this.memberCurrency;
      const balance = withWaited.has(row.id) ? withWaited.get(row.id) : row.balance;
      const foreign = row.settlementCurrency !== null && row.userCurrency !== null && row.settlementCurrency !== row.userCurrency;
      // Nor in its account's currency: it had no rate. At a rate of 0 it counts in no balance.
      const foreignToAccount = row.settlementCurrency !== null && row.accountId !== null && accountCurrency.get(row.accountId) !== row.settlementCurrency;
      return {
        account_key: this.accounts.get(row.accountId),
        appuser_currency_balance: own ? balance : null,
        appuser_currency_exchange_rate: row.userExchangeRate,
        appuser_currency_key: this.currency(row.userCurrency),
        appuser_key: this.member(row.memberId),
        appuser_settlement_amount: row.userAmount,
        // Every member merges into the restoring one, so a row another member spent stays a
        // member's (not Shared), and Shared stays Shared.
        attributed_appuser_key: this.member(row.attributedMemberId ?? null),
        attributed_to_shared: row.attributedToShared ?? false,
        balance,
        bank_merchant_name: row.bankMerchantName ?? null,
        bank_transaction_date: row.bankDate ?? null,
        bank_wait: row.bankWait === BankWait.IN_BALANCE ? BankWait.IN_BALANCE : null,
        description: row.description,
        description_dirty: row.descriptionRaw,
        description_edited_by_user: row.descriptionEditedByUser,
        edited_settlement_amount: row.editedSettlementAmount,
        fx_status: restoredFxStatus(row, { foreign, foreignToAccount }),
        hidden: row.hidden,
        installment_number: row.installmentNumber ?? null,
        installment_plan_key: this.plans.get(row.installmentPlanId),
        installment_unlinked_plan_key: this.plans.get(row.installmentUnlinkedPlanId),
        manual_transfer_role: roles.get(row.id) ?? null,
        merchant_edited_by_user: row.merchantEditedByUser,
        notes: row.notes,
        original_amount: row.originalAmount,
        original_currency_key: this.currency(row.originalCurrency),
        processed: true,
        reviewed: row.reviewed,
        settlement_amount: row.settlementAmount,
        settlement_basis: foreignToAccount ? null : restoredBasis(row),
        settlement_currency_key: this.currency(row.settlementCurrency),
        settlement_exchange_rate: row.settlementExchangeRate,
        statement_date_override: row.statementDateOverride ?? null,
        tenant_key: this.target.tenantKey,
        transaction_date: row.date,
        transaction_key: keyAt(keys, index),
        transaction_merchant_key: this.merchants.get(row.merchantId),
        transaction_status_key: row.status === null ? null : (statuses.get(row.status) ?? null),
        transaction_type_key: row.type === null ? null : (types.get(row.type) ?? null),
        transfer_destination_account_key: this.accounts.get(row.transferDestinationAccountId),
        transfer_destination_goal_key: this.goals.get(row.transferDestinationGoalId),
        transfer_destination_portfolio_key: this.portfolios.get(row.transferDestinationPortfolioId),
        transfer_exchange_rate: row.transferExchangeRate ?? null,
        unedited_settlement_amount: row.uneditedSettlementAmount,
        ...this.stamp(row.createdAt),
      };
    });
    await insertRows(this.db, 'transaction', values);

    // Counterparts point both ways, so they are set once every row exists.
    const pairs = list.flatMap((row) => row.transferCounterpartId === null ? [] : [[this.transactions.require(row.id), this.transactions.require(row.transferCounterpartId)] as const]);
    for (let index = 0; index < pairs.length; index += BATCH) {
      const batch = pairs.slice(index, index + BATCH).map(([key, counterpart]) => sql`(${key}::int, ${counterpart}::int)`);
      await sql`update "transaction" t set transfer_counterpart_key = v.counterpart from (values ${sql.join(batch)}) as v(k, counterpart)
        where t.transaction_key = v.k and t.tenant_key = ${this.target.tenantKey}`.execute(this.db);
    }
    this.count('transactions', list.length);
  }

  /**
   * An export before 1.21 does not say which amounts in the account's currency were worked out at an estimated
   * rate. Mark the ones this server's rates, and the household's own just restored, show to be: the
   * last day that had the rate stored with the amount is too old for the transaction's. Without
   * those rates the amount stands, as one a person stated does.
   */
  private async estimatedAmounts(): Promise<void> {
    if (this.formatMinor >= FX_STATUS_MINOR) return;
    const accountCurrency = new Map(this.rows.accounts.map((row) => [row.id, row.currency]));
    const keys = this.rows.transactions.flatMap((row) => (Number(row.settlementExchangeRate ?? 0) > 0 && !row.bankSynced && row.bankMerchantName == null && row.editedSettlementAmount === null
      && row.accountId !== null && accountCurrency.get(row.accountId) === row.settlementCurrency && row.originalCurrency !== null && row.originalCurrency !== row.settlementCurrency
      ? [this.transactions.require(row.id)] : []));
    for (let index = 0; index < keys.length; index += BATCH) {
      await sql`
        update "transaction" t set fx_status = ${FxStatus.PROVISIONAL}
        where t.transaction_key = any(${keys.slice(index, index + BATCH)}) and t.tenant_key = ${this.target.tenantKey} and t.fx_status is distinct from ${FxStatus.MISSING}
          and abs(t.original_amount * t.settlement_exchange_rate - coalesce(t.unedited_settlement_amount, t.settlement_amount)) <= abs(t.original_amount) * 0.00000001 + 0.0001
          and (select max(known.date) from (
            select r.date, r.rate, r.from_currency_key, r.to_currency_key from exchange_rate r
            union all
            select o.date, o.rate, o.from_currency_key, o.to_currency_key from exchange_rate_override o where o.tenant_key = ${this.target.tenantKey} and o.deleted_at is null
          ) known where known.from_currency_key = t.original_currency_key and known.to_currency_key = t.settlement_currency_key
            and known.date <= t.transaction_date and round(known.rate, 8) = t.settlement_exchange_rate) < t.transaction_date - make_interval(days => ${FX_STALE_AFTER_DAYS})`.execute(this.db);
    }
  }

  private async transactionSplits(): Promise<void> {
    const values = this.rows['transaction-splits'].map((row) => ({
      amount: row.amount,
      category_key: this.categories.get(row.categoryId),
      expense_group_member_key: this.groupMembers.get(row.memberId),
      notes: row.notes,
      position: row.position,
      tenant_key: this.target.tenantKey,
      transaction_key: this.transactions.get(row.transactionId),
      ...this.stamp(),
    }));
    await insertRows(this.db, 'transaction_split', values);
    this.count('transaction-splits', values.length);
  }

  /**
   * Expense groups and their people, before the split lines that name them. A person of the
   * household becomes the restoring member, as every member of the export does; anyone else keeps
   * only a name and email.
   */
  private async expenseGroups(): Promise<void> {
    const groups = this.rows['expense-groups'];
    const groupKeys = await allocateKeys(this.db, 'expense_group', 'expense_group_key', groups.length);
    await insertRows(this.db, 'expense_group', groups.map((row, index) => {
      const key = keyAt(groupKeys, index);
      this.groups.set(row.id, key);
      return { archived: row.archived, created_by_appuser_key: this.target.appuserKey, currency_key: this.currency(row.currency), expense_group_key: key, name: row.name, tenant_key: this.target.tenantKey, ...this.stamp(row.createdAt) };
    }));
    this.count('expense-groups', groups.length);

    const members = this.rows['expense-group-members'];
    const memberKeys = await allocateKeys(this.db, 'expense_group_member', 'expense_group_member_key', members.length);
    await insertRows(this.db, 'expense_group_member', members.map((row, index) => {
      const key = keyAt(memberKeys, index);
      this.groupMembers.set(row.id, key);
      return {
        appuser_key: row.householdMemberId === null ? null : this.target.appuserKey,
        email: row.email,
        expense_group_key: this.groups.get(row.groupId),
        expense_group_member_key: key,
        name: row.name,
        position: row.position,
        tenant_key: this.target.tenantKey,
        ...this.stamp(),
      };
    }));
    this.count('expense-group-members', members.length);
  }

  /** Who paid each shared expense, and the settlements, linked to their transaction when the export holds it. */
  private async expenseGroupActivity(): Promise<void> {
    const expenses = this.rows['expense-group-expenses'];
    await insertRows(this.db, 'expense_group_expense', expenses.map((row) => ({
      expense_group_key: this.groups.get(row.groupId),
      paid_by_member_key: this.groupMembers.get(row.paidByMemberId),
      split_method: row.splitMethod,
      tenant_key: this.target.tenantKey,
      transaction_key: this.transactions.get(row.transactionId),
      ...this.stamp(),
    })));
    this.count('expense-group-expenses', expenses.length);

    const settlements = this.rows['expense-group-settlements'];
    await insertRows(this.db, 'expense_group_settlement', settlements.map((row) => ({
      amount: row.amount,
      currency_key: this.currency(row.currency),
      expense_group_key: this.groups.get(row.groupId),
      from_member_key: this.groupMembers.get(row.fromMemberId),
      notes: row.notes,
      recorded_by_appuser_key: this.target.appuserKey,
      settled_on: row.settledOn,
      tenant_key: this.target.tenantKey,
      to_member_key: this.groupMembers.get(row.toMemberId),
      transaction_key: this.transactions.get(row.transactionId),
      ...this.stamp(row.createdAt),
    })));
    this.count('expense-group-settlements', settlements.length);
  }

  /** The pairs a person kept as two payments, so they are not suggested as one again. */
  private async transactionMatchDismissals(): Promise<void> {
    const values = this.rows['transaction-match-dismissals'].map((row) => ({
      bank_transaction_key: this.transactions.get(row.bankTransactionId),
      dismissed_by_appuser_key: this.target.appuserKey,
      entered_transaction_key: this.transactions.get(row.enteredTransactionId),
      tenant_key: this.target.tenantKey,
      ...this.stamp(row.createdAt),
    }));
    await insertRows(this.db, 'transaction_match_dismissal', values);
    this.count('transaction-match-dismissals', values.length);
  }

  /** Reimbursement links, made by the restoring member. The export kept only live links whose sides it holds. */
  private async transactionReimbursements(): Promise<void> {
    const values = this.rows['transaction-reimbursements'].map((row) => ({
      amount: row.amount,
      expense_transaction_key: this.transactions.get(row.expenseTransactionId),
      linked_by_appuser_key: this.target.appuserKey,
      reimbursement_transaction_key: this.transactions.get(row.reimbursementTransactionId),
      tenant_key: this.target.tenantKey,
      ...this.stamp(row.createdAt),
    }));
    await insertRows(this.db, 'transaction_reimbursement', values);
    this.count('transaction-reimbursements', values.length);
  }

  private async transactionTags(): Promise<void> {
    const values = this.rows['transaction-tags'].map((row) => ({ tag_key: this.tags.get(row.tagId), tenant_key: this.target.tenantKey, transaction_key: this.transactions.get(row.transactionId), ...this.stamp() }));
    let written = 0;
    for (let index = 0; index < values.length; index += BATCH) {
      const result = await this.db.insertInto('transaction_tag').values(values.slice(index, index + BATCH))
        .onConflict((conflict) => conflict.columns(['transaction_key', 'tag_key']).doNothing()).returning('transaction_tag_key').execute();
      written += result.length;
    }
    this.count('transaction-tags', written);
  }

  // --- rules ---

  private remapRule(rule: DataRows['rules'][number]): null | { actions: unknown; conditions: unknown } {
    const ids = (values: unknown, keys: Keys) => {
      const list = Array.isArray(values) ? values : [];
      const mapped = list.map((value) => (typeof value === 'number' ? keys.get(value) : value));
      return mapped.includes(null) ? null : mapped;
    };
    const conditions: Row[] = [];
    for (const condition of rule.conditions) {
      if (condition['field'] === 'account' || condition['field'] === 'category') {
        const values = ids(condition['values'], condition['field'] === 'account' ? this.accounts : this.categories);
        if (!values) return null;
        conditions.push({ ...condition, values });
      } else conditions.push(condition);
    }
    const actions: Row[] = [];
    for (const action of rule.actions) {
      if (action['type'] === 'set_category') {
        const categoryKey = typeof action['categoryId'] === 'number' ? this.categories.get(action['categoryId']) : null;
        if (categoryKey === null) return null;
        actions.push({ ...action, categoryId: categoryKey });
      } else if (action['type'] === 'add_tags') {
        const tagIds = ids(action['tagIds'], this.tags);
        if (!tagIds) return null;
        actions.push({ ...action, tagIds });
      } else if (action['type'] === 'set_merchant' && action['merchantId'] !== undefined) {
        const merchantKey = typeof action['merchantId'] === 'number' ? this.merchants.get(action['merchantId']) : null;
        if (merchantKey === null) return null;
        actions.push({ ...action, merchantId: merchantKey });
      } else actions.push(action);
    }
    const parsedConditions = ruleConditionsSchema.safeParse(conditions);
    const parsedActions = ruleActionsSchema.safeParse(actions);
    if (!parsedConditions.success || !parsedActions.success) return null;
    // A merchant name with nothing left once normalized changes nothing when the rule runs, and
    // the rule form refuses it: the rule comes back without it, so a backup is never refused for it.
    const kept = parsedActions.data.filter((action) => action.type !== 'set_merchant' || action.merchantName === undefined || namesAMerchant(action.merchantName));
    if (kept.length === 0) return null;
    return { actions: kept, conditions: parsedConditions.data };
  }

  private async ruleRows(): Promise<void> {
    const { rows } = await sql<{ top: null | number }>`select max(position) as top from rule where tenant_key = ${this.target.tenantKey} and deleted_at is null`.execute(this.db);
    const top = rows[0]?.top;
    const base = top === null || top === undefined ? 0 : top + 1;
    const values: Row[] = [];
    for (const rule of this.rows.rules) {
      const remapped = this.remapRule(rule);
      if (!remapped) {
        this.warnings.add('rules_skipped', rule.name);
        continue;
      }
      values.push({
        actions: JSON.stringify(remapped.actions),
        active: rule.active,
        conditions: JSON.stringify(remapped.conditions),
        match: rule.match,
        name: rule.name,
        owner_appuser_key: this.member(rule.ownerMemberId),
        position: base + rule.position,
        stop_processing: rule.stopProcessing,
        tenant_key: this.target.tenantKey,
        version: rule.version,
        ...this.stamp(),
      });
    }
    await insertRows(this.db, 'rule', values);
    this.count('rules', values.length);
  }

  // --- recurring, budgets, goal and loan details ---

  private async budgetRows(): Promise<void> {
    const list = this.rows.budgets;
    const keys = await allocateKeys(this.db, 'budget', 'budget_key', list.length);
    // One household budget at most counts goals: a file saying otherwise restores with its first one.
    const countsGoals = list.find((row) => row.countsGoals && row.ownerMemberId === null);
    // Chosen at the very end: until the commit, a marked row would hold up whoever marks another.
    await insertRows(this.db, 'budget', list.map((row, index) => {
      const key = keyAt(keys, index);
      this.budgets.set(row.id, key);
      if (row.ownerMemberId === null) this.goalCounting.restored.push(key);
      if (row === countsGoals) this.goalCounting.chosen = key;
      // A personal budget stays personal: the restoring member's own, as everything personal is here.
      return { appuser_key: this.target.appuserKey, budget_key: key, counts_goals: false, currency_key: this.currency(row.currency), description: row.description, name: row.name, num_adults: row.numAdults, num_dependents: row.numDependents, owner_appuser_key: this.member(row.ownerMemberId), period_start_day: row.periodStartDay, rollover_carries_overspend: row.rolloverCarriesOverspend, tenant_key: this.target.tenantKey, ...this.stamp() };
    }));
    this.count('budgets', list.length);

    const lines = this.rows['budget-categories'];
    const lineKeys = await allocateKeys(this.db, 'budget_template_category', 'budget_template_category_key', lines.length);
    await insertRows(this.db, 'budget_template_category', lines.map((row, index) => ({
      // The app never keeps one with rollover off (`budget-adjustment.ts`).
      adjustment: row.rolloverEnabled ? row.adjustment : null,
      amount_budgeted: row.amount,
      budget_key: this.budgets.get(row.budgetId),
      budget_template_category_key: keyAt(lineKeys, index),
      category_key: this.categories.get(row.categoryId),
      month: row.month,
      recurrency: row.recurrency,
      rollover_enabled: row.rolloverEnabled,
      year: row.year,
    })));
    const links = lines.flatMap((row, index) => [...new Set(row.accountIds)].map((accountId) => ({ account_account_key: this.accounts.get(accountId), budget_template_category_budget_template_category_key: keyAt(lineKeys, index) })));
    await insertRows(this.db, 'budget_template_category_accounts', links);
    this.count('budget-categories', lines.length);

    const incomes = this.rows['budget-incomes'].map((row) => ({ amount: row.amount ?? '0', budget_key: this.budgets.get(row.budgetId), name: row.name, one_time_month: row.oneTimeMonth ?? null, recurrency: row.recurrency ?? 'MONTHLY' }));
    await insertRows(this.db, 'budget_template_income', incomes);
    this.count('budget-incomes', incomes.length);
  }

  private async goalChildren(): Promise<void> {
    const links = new Map<string, Row>();
    for (const row of this.rows['goal-account-links']) {
      const value = { account_key: this.accounts.get(row.accountId), goal_key: this.goals.get(row.goalId), tenant_key: this.target.tenantKey, ...this.stamp() };
      links.set(`${String(value.goal_key)}:${String(value.account_key)}`, value);
    }
    await insertRows(this.db, 'goal_account_link', [...links.values()]);
    this.count('goal-account-links', links.size);

    const activities = this.rows['goal-activities'].map((row) => ({
      amount: row.amount,
      appuser_key: this.target.appuserKey,
      category_key: this.categories.get(row.categoryId),
      counted_amount: row.countedAmount,
      created_by_appuser_key: this.member(row.createdByMemberId),
      currency_key: this.currency(row.currency),
      destination_type: row.destinationType,
      goal_key: this.goals.get(row.goalId),
      in_balance_when_spent: row.inBalanceWhenSpent,
      note: row.note,
      occurred_at: row.occurredAt,
      source_type: row.sourceType,
      tenant_key: this.target.tenantKey,
      transaction_key: this.transactions.get(row.transactionId),
      type: row.type,
      ...this.stamp(),
    }));
    await insertRows(this.db, 'goal_activity', activities);
    this.count('goal-activities', activities.length);

    const fundings = this.rows['goal-transaction-fundings'].map((row) => ({
      amount: row.amount,
      currency_key: this.currency(row.currency),
      funding_type: row.fundingType,
      goal_key: this.goals.get(row.goalId),
      in_balance_when_spent: row.inBalanceWhenSpent,
      reversed_at: row.reversedAt,
      tenant_key: this.target.tenantKey,
      transaction_key: this.transactions.get(row.transactionId),
      ...this.stamp(row.createdAt),
    }));
    await insertRows(this.db, 'goal_transaction_funding', fundings);
    this.count('goal-transaction-fundings', fundings.length);
  }

  private async loanChildren(): Promise<void> {
    const adjustments = this.rows['loan-adjustments'].map((row) => ({
      amount: row.amount,
      created_by_appuser_key: this.target.appuserKey,
      effective_date: row.effectiveDate,
      loan_key: this.loans.get(row.loanId),
      reason: row.reason,
      tenant_key: this.target.tenantKey,
      type: row.type,
      ...this.stamp(),
    }));
    await insertRows(this.db, 'loan_adjustment', adjustments);
    this.count('loan-adjustments', adjustments.length);

    const ratePeriods = this.rows['loan-rate-periods'].map((row) => ({
      annual_interest_rate_bps: row.annualInterestRateBps,
      effective_date: row.effectiveDate,
      loan_key: this.loans.get(row.loanId),
      tenant_key: this.target.tenantKey,
      ...this.stamp(),
    }));
    await insertRows(this.db, 'loan_rate_period', ratePeriods);
    this.count('loan-rate-periods', ratePeriods.length);

    const repayments = this.rows['loan-repayments'].map((row) => ({
      allocation_source: row.allocationSource,
      fee_amount: row.feeAmount,
      interest_amount: row.interestAmount,
      linked_by_appuser_key: this.target.appuserKey,
      loan_key: this.loans.get(row.loanId),
      needs_review: row.needsReview,
      notes: row.notes,
      payment_date: row.paymentDate,
      principal_amount: row.principalAmount,
      tenant_key: this.target.tenantKey,
      total_payment_amount: row.totalPaymentAmount,
      transaction_key: this.transactions.get(row.transactionId),
      ...this.stamp(),
    }));
    await insertRows(this.db, 'loan_repayment_link', repayments);
    this.count('loan-repayments', repayments.length);
  }

  private async recurring(): Promise<void> {
    const list = this.rows['recurring-series'];
    const keys = await allocateKeys(this.db, 'recurring_series', 'recurring_series_key', list.length);
    await insertRows(this.db, 'recurring_series', list.map((row, index) => {
      this.series.set(row.id, keyAt(keys, index));
      return {
        account_key: this.accounts.get(row.accountId),
        amount_type: row.amountType,
        appuser_key: this.member(row.memberId),
        average_amount: row.averageAmount,
        cadence: row.cadence,
        cadence_confidence: row.cadenceConfidence,
        category_key: this.categories.get(row.categoryId),
        confidence_score: row.confidenceScore,
        currency_key: this.currency(row.currency),
        detection_version: row.detectionVersion,
        display_name: row.displayName,
        expected_amount: row.expectedAmount,
        expected_amount_max: row.expectedAmountMax,
        expected_amount_min: row.expectedAmountMin,
        first_seen_at: row.firstSeenAt,
        last_amount: row.lastAmount,
        last_seen_at: row.lastSeenAt,
        merchant_display_name: row.merchantDisplayName,
        next_expected_at: row.nextExpectedAt,
        normalized_merchant_key: row.merchantKey,
        occurrence_count: row.occurrenceCount,
        recurring_series_key: keyAt(keys, index),
        source: row.source,
        status: row.status,
        tenant_key: this.target.tenantKey,
        type: row.type,
        ...this.stamp(),
      };
    }));
    this.count('recurring-series', list.length);
    const occurrences = this.rows['recurring-occurrences'].map((row) => ({
      amount: row.amount,
      currency_key: this.currency(row.currency),
      match_status: row.matchStatus,
      occurrence_date: row.date,
      recurring_series_key: this.series.get(row.seriesId),
      transaction_key: this.transactions.get(row.transactionId),
      ...this.stamp(),
    }));
    await insertRows(this.db, 'recurring_occurrence', occurrences);
    this.count('recurring-occurrences', occurrences.length);
  }

  // --- portfolio transactions and the watchlist ---

  /** The catalogue's key for every asset of the export it knows, by {@link assetKey}. Never writes to the catalogue. */
  private assetKeysCache: Map<string, number> | null = null;

  private async assetKeys(): Promise<Map<string, number>> {
    if (this.assetKeysCache) return this.assetKeysCache;
    const assets = uniqueAssets(this.rows);
    const keys = new Map(this.catalogued);
    for (const [key, value] of await findAssets(this.db, assets.filter((asset) => !keys.has(assetKey(asset))))) keys.set(key, value);
    const traded = new Set(this.rows['portfolio-transactions'].map((row) => assetKey(row.asset)));
    for (const asset of assets) if (!keys.has(assetKey(asset)) && traded.has(assetKey(asset))) this.warnings.add('assets_left_out', asset.symbol);
    this.assetKeysCache = keys;
    return keys;
  }

  private async portfolioTransactions(): Promise<void> {
    const assets = await this.assetKeys();
    const list = this.rows['portfolio-transactions'].filter((row) => assets.has(assetKey(row.asset)));
    if (list.length === 0) {
      this.count('portfolio-transactions', 0);
      return;
    }
    const types = await this.typeKeys('financial_transaction_type', list.map((row) => row.type));
    const brokers = await lookup(this.db, sql`select financial_broker_key as k, display_name as name from financial_broker where display_name = any(${list.map((row) => row.broker).filter(Boolean)}) order by financial_broker_key`);
    const keys = await allocateKeys(this.db, 'financial_transaction', 'transaction_key', list.length);
    const values = list.map((row, index) => {
      if (row.broker && !brokers.has(row.broker)) this.warnings.add('unknown_brokers', row.broker);
      return {
        appuser_key: this.member(row.memberId),
        fee_amount: row.feeAmount,
        fee_currency_key: this.currency(row.feeCurrency),
        financial_asset_key: assets.get(assetKey(row.asset)),
        financial_broker_key: row.broker ? (brokers.get(row.broker) ?? null) : null,
        financial_transaction_type_key: types.get(row.type),
        internal_transaction_id: randomUUID(),
        notes: row.notes,
        original_amount: row.originalAmount,
        original_currency_key: this.currency(row.originalCurrency),
        original_unit_amount: row.originalUnitAmount,
        portfolio_key: this.portfolios.get(row.portfolioId),
        quantity: row.quantity,
        settlement_amount: row.settlementAmount,
        settlement_currency_key: this.currency(row.settlementCurrency),
        settlement_exchange_rate: row.settlementExchangeRate,
        settlement_unit_amount: row.settlementUnitAmount,
        tenant_key: this.target.tenantKey,
        transaction_date: row.date,
        transaction_key: keyAt(keys, index),
        ...this.stamp(),
      };
    });
    await insertRows(this.db, 'financial_transaction', values);
    const details = list.flatMap((row, index) => (row.savingsCertificateTaxExempt === null ? [] : [{ tax_exempt: row.savingsCertificateTaxExempt, transaction_key: keyAt(keys, index), ...this.stamp() }]));
    await insertRows(this.db, 'certificado_aforro_subscription_detail', details);

    // Trades in another currency, in the member's: at the latest rate on or before each trade, as
    // `portfolio-transaction-conversion.ts` stores them (rounded half to even, to four decimals and
    // eight for the unit amount). Without a rate holdings read the settlement amounts.
    const memberCurrency = this.currency(this.memberCurrency);
    if (memberCurrency !== null) {
      await sql`
        update financial_transaction ft
        set appuser_currency_exchange_rate = r.rate, appuser_settlement_amount = ${roundHalfEven(sql`ft.settlement_amount * r.rate`, 4)}, appuser_unit_amount = ${roundHalfEven(sql`ft.settlement_unit_amount * r.rate`, 8)}
        from (
          select f.transaction_key, (select er.rate from exchange_rate er
            where er.from_currency_key = f.settlement_currency_key and er.to_currency_key = ${memberCurrency} and er.date <= f.transaction_date
            order by er.date desc limit 1) as rate
          from financial_transaction f
          where f.transaction_key = any(${keys}) and f.settlement_currency_key <> ${memberCurrency} and f.transaction_date is not null
        ) r
        where ft.transaction_key = r.transaction_key and r.rate is not null and ft.tenant_key = ${this.target.tenantKey}`.execute(this.db);
    }
    this.count('portfolio-transactions', list.length);
  }

  /**
   * The household's prices, on the catalogue's asset and only in that asset's currency, as the app
   * accepts them. A price for an unknown asset, or one the catalogue holds in another currency, is
   * left out and listed; a day the household already priced keeps its own price.
   */
  private async priceOverrides(): Promise<void> {
    const list = this.rows['price-overrides'];
    if (list.length === 0) {
      this.count('price-overrides', 0);
      return;
    }
    const assets = await this.assetKeys();
    const keys = [...new Set(list.flatMap((row) => assets.get(assetKey(row.asset)) ?? []))];
    const { rows: catalogue } = await sql<{ code: null | string; currency_key: null | number; k: number }>`
      select fa.financial_asset_key as k, fa.currency_key, c.code from financial_asset fa left join currency c on c.currency_key = fa.currency_key
      where fa.financial_asset_key = any(${keys})`.execute(this.db);
    const currencyOf = new Map(catalogue.map((row) => [row.k, row]));
    const seen = new Set<string>();
    const values = list.flatMap((row) => {
      const asset = assets.get(assetKey(row.asset));
      const currency = asset === undefined ? undefined : currencyOf.get(asset);
      if (asset === undefined || !currency?.currency_key || currency.code?.toUpperCase() !== row.currency || seen.has(`${asset}:${row.date}`)) {
        this.warnings.add('price_overrides_skipped', row.asset.symbol);
        return [];
      }
      seen.add(`${asset}:${row.date}`);
      return [{
        created_by_appuser_key: this.member(row.createdByMemberId),
        currency_key: currency.currency_key,
        date: `${row.date}T00:00:00.000Z`,
        financial_asset_key: asset,
        note: row.note?.trim() ? row.note.trim() : null,
        price: row.price,
        tenant_key: this.target.tenantKey,
        ...this.stamp(),
      }];
    });
    let written = 0;
    for (let index = 0; index < values.length; index += BATCH) {
      const result = await this.db.insertInto('financial_asset_price_override').values(values.slice(index, index + BATCH))
        .onConflict((conflict) => conflict.columns(['tenant_key', 'financial_asset_key', 'date']).where('deleted_at', 'is', null).doNothing())
        .returning('financial_asset_price_override_key').execute();
      written += result.length;
    }
    this.count('price-overrides', written);
  }

  /**
   * The household's exchange rates, each recorded in the audit trail as added by the restoring
   * member, as when one is added in the app. A day the household already has a rate for keeps it.
   * Returns the restored pairs, for re-conversion.
   */
  private async exchangeRateOverrides(): Promise<{ fromCurrency: string; toCurrency: string }[]> {
    const values = this.rows['exchange-rate-overrides'].map((row) => ({
      created_by_appuser_key: this.member(row.createdByMemberId),
      date: `${row.date}T00:00:00.000Z`,
      from_currency_key: this.currency(row.fromCurrency),
      rate: row.rate,
      tenant_key: this.target.tenantKey,
      to_currency_key: this.currency(row.toCurrency),
      ...this.stamp(),
    }));
    const pairs = new Map<string, { fromCurrency: string; toCurrency: string }>();
    let written = 0;
    for (let index = 0; index < values.length; index += BATCH) {
      const batch = this.rows['exchange-rate-overrides'].slice(index, index + BATCH);
      const result = await this.db.insertInto('exchange_rate_override').values(values.slice(index, index + BATCH))
        .onConflict((conflict) => conflict.columns(['tenant_key', 'from_currency_key', 'to_currency_key', 'date']).where('deleted_at', 'is', null).doNothing())
        .returning(['exchange_rate_override_key', 'from_currency_key', 'to_currency_key', 'date']).execute();
      const byKey = new Map(batch.map((row) => [`${this.currency(row.fromCurrency)}:${this.currency(row.toCurrency)}:${row.date}`, row]));
      const audits = result.map((inserted) => {
        const row = byKey.get(`${String(inserted.from_currency_key)}:${String(inserted.to_currency_key)}:${new Date(inserted.date as Date | string).toISOString().slice(0, 10)}`);
        if (!row) throw new Error('Missing source row for restored exchange rate');
        pairs.set(`${row.fromCurrency}:${row.toCurrency}`, { fromCurrency: row.fromCurrency, toCurrency: row.toCurrency });
        return {
          action: ExchangeRateOverrideAuditAction.CREATED,
          actor_appuser_key: this.target.appuserKey,
          changes: JSON.stringify({ date: { from: null, to: row.date }, rate: { from: null, to: Number(row.rate) } }),
          exchange_rate_override_key: inserted.exchange_rate_override_key,
          tenant_key: this.target.tenantKey,
          ...this.stamp(),
        };
      });
      await insertRows(this.db, 'exchange_rate_override_audit_log', audits);
      written += result.length;
    }
    this.count('exchange-rate-overrides', written);
    return [...pairs.values()];
  }

  private async watchlist(): Promise<void> {
    const values = [...new Set(this.rows.watchlist.map((row) => row.symbol))].map((symbol) => ({ appuser_key: this.target.appuserKey, symbol, tenant_key: this.target.tenantKey, ...this.stamp() }));
    let written = 0;
    for (let index = 0; index < values.length; index += BATCH) {
      const result = await this.db.insertInto('watchlist').values(values.slice(index, index + BATCH))
        .onConflict((conflict) => conflict.columns(['appuser_key', 'tenant_key', 'symbol']).doNothing()).returning('watchlist_key').execute();
      written += result.length;
    }
    this.count('watchlist', written);
  }
}

async function insertRows(db: Db, table: string, rows: Row[]): Promise<void> {
  for (let index = 0; index < rows.length; index += BATCH) {
    await db.insertInto(table).values(rows.slice(index, index + BATCH)).execute();
  }
}

/** `count` fresh keys from `table`'s sequence, ascending, so restored rows keep the export's order. */
async function allocateKeys(db: Db, table: string, column: string, count: number): Promise<number[]> {
  if (count === 0) return [];
  const { rows } = await sql<{ k: number }>`select nextval(pg_get_serial_sequence(${table}, ${column}))::int as k from generate_series(1, ${count})`.execute(db);
  return rows.map((row) => row.k).sort((a, b) => a - b);
}

function keyAt(keys: readonly number[], index: number): number {
  const key = keys[index];
  if (key === undefined) throw new Error(`Missing allocated key for row ${index}`);
  return key;
}

/** A UTC calendar day as `YYYY-MM-DD`, so a `date` column reads it the same in any time zone. */
function calendarDay(date: Date | null): null | string {
  return date ? date.toISOString().slice(0, 10) : null;
}

async function lookup(db: Db, query: ReturnType<typeof sql<{ k: number; name: string }>>): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  for (const row of (await query.execute(db)).rows) if (!map.has(row.name)) map.set(row.name, row.k);
  return map;
}

/**
 * A transaction's `fxStatus` as the export has it (1.21), where the row's own amounts allow it. A
 * later rate works a `provisional` amount out again, so one that was stated is never taken for one,
 * whatever the file says: in its owner's currency only an amount that is its original at its rate is
 * an estimate, and a row a bank sent never has one. An older export has no status: converted is `exact`
 * until {@link HouseholdRestore.estimatedAmounts} finds the estimates.
 */
function restoredFxStatus(row: DataRows['transactions'][number], { foreign, foreignToAccount }: { foreign: boolean; foreignToAccount: boolean }): 'exact' | 'missing' | 'provisional' | null {
  const rate = row.settlementExchangeRate === null ? null : Number(row.settlementExchangeRate);
  if (foreignToAccount && rate === NOT_COUNTED) return 'missing';
  // With no amount in the member's currency it is left for the FX job to convert.
  if (row.userAmount === null) return foreign || foreignToAccount ? 'missing' : null;
  if (row.fxStatus === undefined) return foreign ? 'exact' : null;
  if (row.fxStatus === 'missing') return 'exact';
  // What a row from a bank counts for stands: the restored account has no bank balance to hold it to.
  if ((row.bankSynced || row.bankMerchantName != null) && (foreign || row.fxStatus === 'provisional')) return 'exact';
  if (row.fxStatus !== 'provisional') return row.fxStatus;
  // In another currency the owner's amount is a conversion of its own, which may be the estimate.
  if (foreign) return 'provisional';
  const basis = restoredBasis(row);
  const estimated = basis === null ? isAtItsRate(row) : basis === 'estimated';
  return estimated ? 'provisional' : 'exact';
}

/** Whether the row's amount before any edit is what its stored rate makes of its original one. */
function isAtItsRate(row: DataRows['transactions'][number]): boolean {
  const rate = Number(row.settlementExchangeRate ?? 0);
  const settled = row.uneditedSettlementAmount ?? row.settlementAmount;
  return rate > 0 && settled !== null && row.originalAmount !== null && row.originalCurrency !== null
    && row.originalCurrency !== row.settlementCurrency && isAmountAtRate(Number(settled), Number(row.originalAmount), rate);
}

/**
 * A transaction's `settlementBasis` as the export has it (1.22). An amount that is not its original at
 * its rate was stated, whatever the file says, and so was one a bank sent. Null in an older export:
 * the row is read from its rate and `fxStatus`.
 */
function restoredBasis(row: DataRows['transactions'][number]): 'estimated' | 'exact' | 'stated' | null {
  if (row.settlementBasis === undefined || row.settlementAmount === null) return null;
  if (row.bankSynced || row.bankMerchantName != null) return 'stated';
  if (row.settlementBasis === null) return null;
  return isAtItsRate(row) ? row.settlementBasis : 'stated';
}
