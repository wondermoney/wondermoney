import type { EntityManager } from '@mikro-orm/postgresql';

import { DI } from '@app/database/di';
import {
  assertDemoResetPreflight,
  buildResetInvariantSummary,
  ensureSingleDemoEntity,
} from '@app/database/scripts/reset-demo-data.helpers';
import { demoPersona } from '@app/database/seeders/demo/demo-fixtures';
import { Account } from '@entity/Account';
import { Appuser, AppuserAccountType } from '@entity/Appuser';
import { AppuserTenant } from '@entity/AppuserTenant';
import { BackgroundOperation, BackgroundOperationStatus } from '@entity/BackgroundOperation';
import { Budget } from '@entity/Budget';
import { Loan } from '@entity/Loan';
import { Portfolio } from '@entity/Portfolio';
import { Tenant, TenantType } from '@entity/Tenant';
import { TransactionOCRImport, TransactionOCRImportStatus } from '@entity/TransactionOCRImport';
import { isDemoCompanionProfile } from '@service/demo-data/demo-companion';
import { upsertDemoHouseholdCore } from '@service/demo-data/demo-household-core';

export interface DemoResetResult {
  demoAppuser: number;
  demoLink: number;
  demoTenant: number;
  summary: ReturnType<typeof buildResetInvariantSummary>;
}

/**
 * Put the demo household's core objects (accounts, budget, portfolios, loans) back as the fixtures
 * have them (`pnpm demo:reset`). Transactions and imports stay as they are.
 *
 * It refuses, changing nothing, anything that is not exactly the demo household: the one active
 * household of the demo's name and type, owned by the demo account, whose members are the demo
 * account and at most the seeded example member. It also refuses while the demo account belongs to, or owns
 * any of these objects in, another household, since they are matched by their owner.
 */
export async function resetDemoHousehold(em: EntityManager = DI.em): Promise<DemoResetResult> {
  return em.transactional(async (tx) => {
    const demoAppuser = ensureSingleDemoEntity(
      await tx.find(Appuser, {
        accountType: AppuserAccountType.DEMO,
        deletedAt: null,
        emailAddress: demoPersona.email,
        recordActive: true,
      }),
      'demo appuser',
    );
    const demoTenant = ensureSingleDemoEntity(
      await tx.find(
        Tenant,
        {
          deletedAt: null,
          name: demoPersona.householdName,
          recordActive: true,
          tenantType: TenantType.DEMO,
        },
        { populate: ['ownerAppuserKey'] },
      ),
      'demo tenant',
    );

    if (demoTenant.ownerAppuserKey.appuserKey !== demoAppuser.appuserKey) {
      throw new Error('Demo tenant owner does not match demo appuser');
    }

    const [pendingImports, pendingOperations] = await Promise.all([
      tx.count(TransactionOCRImport, { status: TransactionOCRImportStatus.STARTED, tenantKey: demoTenant }),
      tx.count(BackgroundOperation, {
        status: { $in: [BackgroundOperationStatus.QUEUED, BackgroundOperationStatus.RUNNING] },
        tenantKey: demoTenant,
      }),
    ]);
    assertDemoResetPreflight({ pendingImports, pendingOperations });

    const links = await tx.find(
      AppuserTenant,
      { $or: [{ appuserKey: demoAppuser }, { tenantKey: demoTenant }], deletedAt: null, recordActive: true },
      { populate: ['appuserKey'] },
    );
    const ownLinks = links.filter((link) => link.appuserKey.appuserKey === demoAppuser.appuserKey);
    const demoLink = ensureSingleDemoEntity(ownLinks, 'household of the demo appuser');
    const strangers = links.filter((link) => link !== demoLink && !isDemoCompanionProfile(link.appuserKey));
    if (demoLink.tenantKey.tenantKey !== demoTenant.tenantKey || strangers.length > 0) {
      throw new Error(
        `Demo identity check failed: ${JSON.stringify({ demoLinkIsInDemoTenant: demoLink.tenantKey.tenantKey === demoTenant.tenantKey, otherMembers: strangers.length })}`,
      );
    }

    const elsewhere = { tenantKey: { $ne: demoTenant } };
    const ownedElsewhere = [
      await tx.count(Account, { accountOwnerAppuserKey: demoAppuser, ...elsewhere }),
      await tx.count(Budget, { appuserKey: demoAppuser, ...elsewhere }),
      await tx.count(Loan, { ownerAppuserKey: demoAppuser, ...elsewhere }),
      await tx.count(Portfolio, { portfolioOwnerAppuserKey: demoAppuser, ...elsewhere }),
    ].reduce((sum, count) => sum + count, 0);
    if (ownedElsewhere > 0) throw new Error(`The demo appuser owns ${ownedElsewhere} objects in another household`);

    await upsertDemoHouseholdCore(tx, demoAppuser, demoTenant);

    await tx.flush();

    const [accounts, budgets, loans, portfolios] = await Promise.all([
      tx.count(Account, { tenantKey: demoTenant }),
      tx.count(Budget, { appuserKey: demoAppuser }),
      tx.count(Loan, { tenantKey: demoTenant }),
      tx.count(Portfolio, { tenantKey: demoTenant }),
    ]);

    const summary = buildResetInvariantSummary({
      accounts,
      budgets,
      loans,
      pendingImports,
      pendingOperations,
      portfolios,
    });

    if (!summary.hasAtLeastTwoDemoAccounts || !summary.hasBudget || !summary.hasLoan || !summary.hasPortfolio) {
      throw new Error(`Demo reset invariants failed: ${JSON.stringify(summary)}`);
    }

    return {
      demoAppuser: demoAppuser.appuserKey,
      demoLink: demoLink.appuserTenantKey,
      demoTenant: demoTenant.tenantKey,
      summary,
    };
  });
}
