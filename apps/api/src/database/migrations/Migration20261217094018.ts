import { Migration } from '@mikro-orm/migrations';

/**
 * Every live merchant belongs to a household. Merchants with no household (bank sync and imports
 * created them before 1.31) were split into each household's own by the `split-shared-merchants`
 * command of 1.31 and 1.32, which this release no longer has.
 *
 * Before the constraint, a check that the command has run: while a live merchant has no household,
 * or a household's transaction, template or rule (deleted ones included) names another household's
 * merchant, the migration stops with a message telling the operator to run the command on the
 * earlier release, and none of the data is changed. It only reads; it never moves or deletes a row. A rule's
 * merchant is in its `set_merchant` actions, read as the command read them. Two kinds of merchant with
 * no household the command leaves as they are (a name with nothing left once normalized, and one a
 * transaction with no household uses) are counted apart, and the message says that running the
 * command again does not clear them.
 *
 * The constraint is added `not valid` and validated in the same transaction, as
 * `Migration20261025150000` does: the check above has just shown that no row breaks it, so the
 * validation finds nothing, and it leaves no unvalidated constraint behind for a later release.
 */
export class Migration20261217094018 extends Migration {

  override name = 'Migration20261217094018';

  override up(): void | Promise<void> {
    this.addSql(`do $$
declare
  without_household bigint;
  without_name bigint;
  on_rows_without_household bigint;
  of_another_household bigint;
  refusal text;
begin
  -- Live merchants with no household. Two kinds the command leaves as they are, so running it again
  -- does not clear them: a name with nothing left once normalized (spaces and combining marks only,
  -- as \`normalizeMerchantName\` reads it), and one a transaction that belongs to no household uses.
  select count(*),
    count(*) filter (where regexp_replace(normalize(m."name", NFD), '[\\u0300-\\u036f[:space:]]', '', 'g') = ''),
    count(*) filter (where regexp_replace(normalize(m."name", NFD), '[\\u0300-\\u036f[:space:]]', '', 'g') <> ''
      and exists (select 1 from "transaction" t where t."transaction_merchant_key" = m."transaction_merchant_key" and t."tenant_key" is null))
  into without_household, without_name, on_rows_without_household
  from "transaction_merchant" m where m."tenant_key" is null and m."deleted_at" is null;
  select count(*) into of_another_household from (
    select 1 from "transaction" t join "transaction_merchant" m on m."transaction_merchant_key" = t."transaction_merchant_key"
    where m."tenant_key" <> t."tenant_key"
    union all
    select 1 from "transaction_template" tt join "transaction_merchant" m on m."transaction_merchant_key" = tt."transaction_merchant_key"
    where m."tenant_key" <> tt."tenant_key"
    union all
    select 1 from "rule" r
      cross join lateral jsonb_array_elements(case when jsonb_typeof(r."actions") = 'array' then r."actions" else '[]'::jsonb end) action
      join "transaction_merchant" m on action ->> 'type' = 'set_merchant' and jsonb_typeof(action -> 'merchantId') = 'number'
        and m."transaction_merchant_key" = (action ->> 'merchantId')::numeric
    where m."tenant_key" <> r."tenant_key"
  ) named;
  if without_household > 0 or of_another_household > 0 then
    refusal := format(
      'This version of WonderMoney needs every merchant to belong to a household, and the split-shared-merchants command has not finished on this database: %s merchant(s) have no household, and %s transaction(s), template(s) or rule(s) use another household''s merchant. None of your data was changed. Go back to WonderMoney 1.32 (or 1.31.x), run split-shared-merchants there (a dry run, then with --apply, as "Give each household its own merchants" in the self-hosting docs, Bank sync health, describes), then upgrade again.',
      without_household, of_another_household);
    if without_name > 0 or on_rows_without_household > 0 then
      refusal := refusal || format(
        ' Of the merchants with no household, %s have a name with nothing left once normalized and %s are used by transactions that belong to no household: split-shared-merchants leaves these as they are, so running it again does not clear them. See that same docs section, or open an issue at https://github.com/wondermoney/wondermoney/issues.',
        without_name, on_rows_without_household);
    end if;
    raise exception using errcode = 'P0001', message = refusal;
  end if;
end
$$;`);
    this.addSql(`alter table "transaction_merchant" add constraint "transaction_merchant_live_household_check" check ("deleted_at" is not null or "tenant_key" is not null) not valid;`);
    this.addSql(`alter table "transaction_merchant" validate constraint "transaction_merchant_live_household_check";`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "transaction_merchant" drop constraint if exists "transaction_merchant_live_household_check";`);
  }

}
