import type { Request, Response } from 'express';

import { DI } from '@app/database/di';
import { BankConnection } from '@entity/BankConnection';
import { authedUser } from '@middleware/authed-context';
import { HOUSEHOLD_READ_ONLY_MESSAGE } from '@middleware/household';
import accountInitialSyncEnqueueService, { AccountInitialSyncQueueError } from '@service/account/account-initial-sync-enqueue.service';
import { completeLegacyBankMigration, getLegacyBankMigration, legacyBankMigrationOverview } from '@service/enable-banking/legacy-bank-migration.service';
import { householdCan } from '@service/household/household-permissions';
import { ERROR_CODE, ForbiddenError, InternalServerError } from '@utils/errors';
import { bankConnectionSyncsRequestSchema, completeLegacyBankMigrationRequestSchema } from '@validators/banking';
import { zParse } from '@validators/parser';

export async function finishLegacyBankMigration(req: Request, res: Response) {
  const scope = migrationScope(req);
  const { body: { decisions }, params: { connectionId } } = await zParse(completeLegacyBankMigrationRequestSchema, req);
  const result = await completeLegacyBankMigration(DI.em, scope, connectionId, decisions);
  if (result.accountsLinked === 0) return res.json({ accountsLinked: 0 });
  if (!result.bankConnectionKey) throw new InternalServerError('Bank connection is required to start sync');
  const connection = await DI.em.findOneOrFail(BankConnection, { appuserKey: { appuserKey: scope.appuserKey }, bankConnectionKey: result.bankConnectionKey, tenantKey: { tenantKey: scope.tenantKey } });
  try {
    await accountInitialSyncEnqueueService.enqueue(connection, { enqueue: req.enqueue });
  } catch (error) {
    if (!(error instanceof AccountInitialSyncQueueError) || !error.queueAccepted) throw error;
  }
  return res.json({ accountsLinked: result.accountsLinked });
}

export async function readLegacyBankMigration(req: Request, res: Response) {
  const scope = migrationScope(req);
  const { params: { connectionId } } = await zParse(bankConnectionSyncsRequestSchema, req);
  return res.json(await getLegacyBankMigration(DI.em, scope, connectionId));
}

export async function readLegacyBankMigrationOverview(req: Request, res: Response) {
  if (!householdCan(req.householdRole, 'writeSharedData')) return res.json({ legacyAccountCount: 0, pending: [] });
  return res.json(await legacyBankMigrationOverview(DI.em, migrationScope(req)));
}

function migrationScope(req: Request) {
  const user = authedUser(req);
  if (!householdCan(req.householdRole, 'writeSharedData')) throw new ForbiddenError(HOUSEHOLD_READ_ONLY_MESSAGE, ERROR_CODE.HOUSEHOLD_READ_ONLY);
  if (!req.tenant?.tenantKey) throw new InternalServerError('Authenticated tenant is required to review a bank connection');
  return { appuserKey: user.appuserKey, tenantKey: req.tenant.tenantKey };
}
