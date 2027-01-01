import type { Request } from 'express';

import { DI } from '@app/database/di';
import { authedContext } from '@middleware/authed-context';
import { assertReferencesVisible } from '@service/rules/rule.service';
import { zParse } from '@validators/parser';
import { createRuleRequestSchema } from '@validators/rule';

/**
 * The rule route's `stillAllowed` check, as those in `request-key-access.ts`: a rule may name only
 * accounts its author may change, and categories, tags and merchants that are still there. In a file
 * of its own, so that the other routes don't load the rule service.
 */
export async function ruleReferencesStillVisible(req: Request): Promise<void> {
  const { appuserKey, tenantKey } = authedContext(req);
  const { body } = await zParse(createRuleRequestSchema, req);
  await assertReferencesVisible(DI.em, { appuserKey, tenantKey }, body.conditions, body.actions);
}
