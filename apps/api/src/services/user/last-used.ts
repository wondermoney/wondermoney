import type { EntityManager } from '@mikro-orm/postgresql';

import { type Appuser, AppuserAccountType } from '@entity/Appuser';
import logger from '@utils/logger';

/**
 * Records that the person used WonderMoney today (`appuser.last_used_on`, a UTC day), from any
 * client: `getUser` calls it for the web app, the mobile app and personal API tokens, and the MCP
 * check for AI clients. A calendar app that polls the calendar feed is not the person using it.
 *
 * Written at most once a day per person: the loaded row says whether today is already recorded, and
 * the update checks again. It passes over a row someone else has locked, since the day's next
 * request can write it, and a failure is logged and never fails the request.
 */
export async function recordLastUsed(
  em: Pick<EntityManager, 'getConnection'>,
  appuser: Pick<Appuser, 'accountType' | 'appuserKey' | 'lastUsedOn'>,
  now: Date = new Date(),
): Promise<void> {
  const today = now.toISOString().slice(0, 10);
  // The demo account is shared by every visitor: not a person.
  if (appuser.accountType === AppuserAccountType.DEMO || (appuser.lastUsedOn && appuser.lastUsedOn >= today)) return;
  try {
    await em.getConnection().execute(
      `update "appuser" set "last_used_on" = ?
        where "appuser_key" = (
          select "a"."appuser_key" from "appuser" "a"
           where "a"."appuser_key" = ? and "a"."deleted_at" is null and ("a"."last_used_on" is null or "a"."last_used_on" < ?)
             for no key update skip locked)`,
      [today, appuser.appuserKey, today],
      'run',
    );
  } catch (error) { // no-excuse-ok: catch -- a missed day must never fail the request it follows
    logger.warn({ appuserKey: appuser.appuserKey, error }, 'Day of last use not recorded');
  }
}
