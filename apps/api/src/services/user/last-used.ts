import type { EntityManager } from '@mikro-orm/postgresql';

import { queryOne } from '@app/database/query-one';
import { type Appuser, AppuserAccountType } from '@entity/Appuser';
import logger from '@utils/logger';

/**
 * The people found to have tips to get started off on `day`. Their row never says today is recorded,
 * so without this each of their requests would ask again. Per process, and one day's worth.
 */
const tipsOff = { day: '', people: new Set<number>() };

/**
 * Records that the person used WonderMoney today (`appuser.last_used_on`, a UTC day), from any
 * client: `getUser` calls it for the web app, the mobile app and personal API tokens, and the MCP
 * check for AI clients. A calendar app that polls the calendar feed is not the person using it.
 *
 * The quiet and first-plan tips read the day, so nothing is recorded for someone who cannot get them: who
 * turned off tips to get started, or every optional email. Turning them off also clears the day
 * ({@link forgetLastUsed}), so once on again it starts from empty, the next day at the latest.
 *
 * At most one query a day per person, in each API process for someone with the tips off: the loaded
 * row says whether today is already recorded, and the update checks again. It passes over a row
 * someone else has locked, since the day's next request can write it, and a failure is logged and
 * never fails the request.
 */
export async function recordLastUsed(
  em: Pick<EntityManager, 'getConnection'>,
  appuser: Pick<Appuser, 'accountType' | 'appuserKey' | 'lastUsedOn' | 'marketingOptOut'>,
  now: Date = new Date(),
): Promise<void> {
  const today = now.toISOString().slice(0, 10);
  // The demo account is shared by every visitor: not a person.
  if (appuser.accountType === AppuserAccountType.DEMO || (appuser.lastUsedOn && appuser.lastUsedOn >= today)) return;
  if (appuser.marketingOptOut || (tipsOff.day === today && tipsOff.people.has(appuser.appuserKey))) return;
  try {
    const person = await queryOne<{ tipsOff: boolean }>(
      em.getConnection(),
      `with "person" as (
         select "a"."appuser_key", "a"."marketing_opt_out" is not null or exists (
                  select 1 from "email_notification_preference" "p"
                   where "p"."appuser_key" = "a"."appuser_key" and "p"."deleted_at" is null and "p"."growth_emails_enabled" = false) as "tips_off"
           from "appuser" "a"
          where "a"."appuser_key" = ? and "a"."deleted_at" is null and ("a"."last_used_on" is null or "a"."last_used_on" < ?)
            for no key update of "a" skip locked),
       "recorded" as (
         update "appuser" set "last_used_on" = ? from "person"
          where "appuser"."appuser_key" = "person"."appuser_key" and not "person"."tips_off")
       select "tips_off" as "tipsOff" from "person"`,
      [appuser.appuserKey, today, today],
    );
    if (!person?.tipsOff) return;
    if (tipsOff.day !== today) {
      tipsOff.day = today;
      tipsOff.people.clear();
    }
    tipsOff.people.add(appuser.appuserKey);
  } catch (error) { // no-excuse-ok: catch -- a missed day must never fail the request it follows
    logger.warn({ appuserKey: appuser.appuserKey, error }, 'Day of last use not recorded');
  }
}

/**
 * Forgets the last day of use of someone who turns off tips to get started or every optional email,
 * in the transaction that does so. When the quiet email last went (`appuser.quiet_email_at`) stays:
 * without it, turning the tips off and on could bring a second one within six months.
 */
export async function forgetLastUsed(tx: EntityManager, appuserKey: number): Promise<void> {
  await tx.getConnection().execute(
    'update "appuser" set "last_used_on" = null where "appuser_key" = ? and "last_used_on" is not null',
    [appuserKey],
    'run',
    tx.getTransactionContext(),
  );
}
