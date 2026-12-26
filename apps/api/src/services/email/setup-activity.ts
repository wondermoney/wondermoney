/** The columns of the surrounding query that name the person and their household. Written by the caller, never input. */
export interface SetupActivityScope {
  appuserKey: string;
  tenantKey: string;
}

/**
 * SQL: the person took no setup step between `since` and `now`, that is, they neither generated nor
 * activated a bank key and no account was added to their household. The server records both
 * whichever app the person uses, so a reminder or tip can wait until they stop, on the web and in
 * the mobile app alike.
 */
export function noSetupStepSince(scope: SetupActivityScope, since: Date, now: Date): { params: Date[]; sql: string } {
  return {
    params: [since, now, since, now],
    sql: `not exists (
          select 1 from "enable_banking_credential" "step_key"
           where "step_key"."appuser_key" = ${scope.appuserKey} and "step_key"."updated_at" > ? and "step_key"."updated_at" <= ?)
        and not exists (
          select 1 from "account" "step_account"
           where "step_account"."tenant_key" = ${scope.tenantKey} and "step_account"."deleted_at" is null and "step_account"."created_at" > ? and "step_account"."created_at" <= ?)`,
  };
}
