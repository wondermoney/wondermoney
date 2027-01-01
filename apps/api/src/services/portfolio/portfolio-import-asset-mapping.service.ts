import { LockMode } from '@mikro-orm/core';

import { DI } from '@app/database/di';
import type { Appuser } from '@entity/Appuser';
import { FinancialAsset } from '@entity/FinancialAsset';
import { PortfolioImportAssetCandidate } from '@entity/PortfolioImportAssetCandidate';
import { PortfolioImportAssetGroup, PortfolioImportAssetGroupSelectedAction, PortfolioImportAssetGroupStatus } from '@entity/PortfolioImportAssetGroup';
import { PortfolioImportRow, PortfolioImportRowStatus } from '@entity/PortfolioImportRow';
import { type PortfolioImportSession, PortfolioImportSessionStatus } from '@entity/PortfolioImportSession';
import { marketData } from '@service/market-data/registry';
import { BadRequestError, ConflictError, ERROR_CODE, NotFoundError, UnprocessableEntityError } from '@utils/errors';

import portfolioImportAssetMappingReuseService from './portfolio-import-asset-mapping-reuse.service';
import { buildPortfolioImportAssetIdentityHash, type PortfolioImportAssetIdentity } from './portfolio-import-asset-resolution.utils';
import { applyExistingTradesRule, countExistingTradeRows, isPositionsSession, positionsSessionStatus } from './portfolio-import-positions';
import { buildImportSessionSummary, canConfirm, type ImportSessionSummary, recomputeImportSessionStatus } from './portfolio-import-session-state';
import portfolioImportSessionService from './portfolio-import-session.service';

export interface ConfirmPortfolioImportAssetMappingsInput {
  appuser: Appuser;
  decisions: PortfolioImportAssetMappingDecision[];
  importSessionId: number;
  tenant: { tenantKey: number };
}

export interface ConfirmPortfolioImportAssetMappingsResult {
  importSessionId: number;
  status: PortfolioImportSessionStatus;
  summary: ImportSessionSummary;
}

export type PortfolioImportAssetMappingDecision =
  | { action: 'skip_group'; groupId: number; skipReason?: string }
  | { action: 'use_candidate'; candidateId: number; groupId: number }
  | { action: 'use_existing_asset'; financialAssetId: number; groupId: number }
  /** `confirmedAssetId`: the asset `GET /v1/financial-markets/ticker/known` showed for the ticker. */
  | { action: 'use_external_symbol'; confirmedAssetId?: number; groupId: number; symbol: string };

class PortfolioImportAssetMappingService {
  async confirmAssetMappings(input: ConfirmPortfolioImportAssetMappingsInput): Promise<ConfirmPortfolioImportAssetMappingsResult> {
    const uniqueGroupIds = [...new Set(input.decisions.map((decision) => decision.groupId))];
    if (uniqueGroupIds.length !== input.decisions.length) throw new BadRequestError('Duplicate asset group decision');

    // A symbol may be looked up at the market-data provider over HTTP. That happens here, so the
    // transaction below does database work only and holds the import's row no longer than it takes.
    const assetKeyByGroup = await this.resolveAssets(input);

    return DI.em.transactional(async (em) => {
      // Locked, as the confirm does: a save whose answer got lost may still be running when the
      // import is confirmed, and would set the status back from importing.
      const session = await portfolioImportSessionService.getOwnedSession({ appuser: input.appuser, importSessionId: input.importSessionId, tenant: input.tenant }, { em, lockMode: LockMode.PESSIMISTIC_WRITE });
      assertMappingsCanChange(session);

      const allGroups = await em.find(PortfolioImportAssetGroup, { deletedAt: undefined, portfolioImportSessionKey: session });
      const groupById = new Map(allGroups.map((group) => [group.portfolioImportAssetGroupKey, group]));
      const allRows = await em.find(PortfolioImportRow, { deletedAt: undefined, portfolioImportSessionKey: session });
      const affectedRows = allRows.filter((row) => {
        const rowGroup = row.assetGroupKey;
        const rowGroupKey = rowGroup?.portfolioImportAssetGroupKey;
        return rowGroupKey !== undefined && uniqueGroupIds.includes(rowGroupKey);
      });
      const plannedActions: { asset?: FinancialAsset; decision: PortfolioImportAssetMappingDecision; group: PortfolioImportAssetGroup }[] = [];

      for (const decision of input.decisions) {
        const group = groupById.get(decision.groupId);
        if (!group) throw new NotFoundError('Asset group not found');
        if (decision.action === 'skip_group') {
          plannedActions.push({ decision, group });
          continue;
        }
        const asset = await em.findOne(FinancialAsset, { deletedAt: undefined, financialAssetKey: assetKeyByGroup.get(decision.groupId) });
        if (!asset) throw new NotFoundError('Financial asset not found');
        plannedActions.push({ asset, decision, group });
      }
      const groups = plannedActions.map(({ group }) => group);

      if (session.financialBrokerKey) {
        for (const action of plannedActions) {
          if (action.decision.action === 'skip_group' || !isConfirmed(action.decision)) continue;

          const identity = this.identityFromGroup(action.group);
          const identityHash = action.group.identityHash || buildPortfolioImportAssetIdentityHash(identity);
          await portfolioImportAssetMappingReuseService.saveReusableMapping({
            financialAsset: action.asset!,
            financialBroker: session.financialBrokerKey,
            identity,
            identityHash,
            tenant: session.tenantKey,
          }, em);
        }
      }

      for (const action of plannedActions) {
        const group = action.group;
        if (action.decision.action === 'use_candidate' || action.decision.action === 'use_external_symbol') {
          group.status = PortfolioImportAssetGroupStatus.SELECTED;
          group.selectedAction = PortfolioImportAssetGroupSelectedAction.USE_CANDIDATE;
          group.selectedFinancialAssetKey = action.asset;
          group.resolutionReason = action.decision.action === 'use_external_symbol' ? 'user_selected_external_symbol' : 'user_selected_candidate';
          this.applyReadyAssetToRows(affectedRows, group, action.asset!, PortfolioImportRowStatus.READY);
        } else if (action.decision.action === 'use_existing_asset') {
          group.status = PortfolioImportAssetGroupStatus.SELECTED;
          group.selectedAction = PortfolioImportAssetGroupSelectedAction.USE_EXISTING_ASSET;
          group.selectedFinancialAssetKey = action.asset;
          group.resolutionReason = 'user_selected_existing_asset';
          this.applyReadyAssetToRows(affectedRows, group, action.asset!, PortfolioImportRowStatus.READY);
        } else {
          group.status = PortfolioImportAssetGroupStatus.SKIPPED;
          group.selectedAction = PortfolioImportAssetGroupSelectedAction.SKIP_GROUP;
          group.selectedFinancialAssetKey = undefined;
          group.resolutionReason = 'user_skipped_group';
          this.applySkippedRows(affectedRows, group, action.decision.skipReason ?? 'Asset group skipped by user');
        }
      }

      // Positions: a row whose new asset the portfolio already trades is held back again.
      await applyExistingTradesRule(em, session, affectedRows, { assetChanged: true });
      const positions = isPositionsSession(session);
      const summary = { ...buildImportSessionSummary(allRows, allGroups), ...(positions ? countExistingTradeRows(allRows) : {}) };
      session.summaryJson = { ...(session.summaryJson ?? {}), ...summary };
      session.status = positions ? positionsSessionStatus(allRows, allGroups) : recomputeImportSessionStatus(allRows, allGroups);
      // The summary the clients read must agree with the status the decisions produced.
      session.summaryJson = { ...session.summaryJson, canConfirm: canConfirm(session) };

      await em.persist([session, ...groups, ...affectedRows]).flush();
      // A previous worker may have stored exception text alongside the counts.
      const diagnostics = new Set(['assetResolutionError', 'columnMappingWarning', 'errorCode', 'failureReason', 'importMaintenanceError', 'importWorkerError', 'parserError', 'parseWorkerError']);
      const response = Object.fromEntries(Object.entries(session.summaryJson).filter(([key]) => !diagnostics.has(key)));
      return { importSessionId: session.portfolioImportSessionKey, status: session.status, summary: { ...response, ...summary } };
    }, { clear: true });
  }

  private applyReadyAssetToRows(rows: PortfolioImportRow[], group: PortfolioImportAssetGroup, asset: FinancialAsset, nextStatus: PortfolioImportRowStatus.READY) {
    for (const row of rows) {
      const rowGroup = row.assetGroupKey;
      const rowGroupKey = rowGroup?.portfolioImportAssetGroupKey;
      if (rowGroup !== group && rowGroupKey !== group.portfolioImportAssetGroupKey) continue;
      if ([PortfolioImportRowStatus.DUPLICATE, PortfolioImportRowStatus.FAILED, PortfolioImportRowStatus.IMPORTED, PortfolioImportRowStatus.INVALID].includes(row.status)) continue;
      if ([PortfolioImportRowStatus.NEEDS_ASSET_REVIEW, PortfolioImportRowStatus.READY, PortfolioImportRowStatus.SKIPPED, PortfolioImportRowStatus.VALID].includes(row.status)) {
        row.status = nextStatus;
        row.financialAssetKey = asset;
        row.skipReason = undefined;
      }
    }
  }

  private applySkippedRows(rows: PortfolioImportRow[], group: PortfolioImportAssetGroup, skipReason: string) {
    for (const row of rows) {
      const rowGroup = row.assetGroupKey;
      const rowGroupKey = rowGroup?.portfolioImportAssetGroupKey;
      if (rowGroup !== group && rowGroupKey !== group.portfolioImportAssetGroupKey) continue;
      if ([PortfolioImportRowStatus.DUPLICATE, PortfolioImportRowStatus.FAILED, PortfolioImportRowStatus.IMPORTED, PortfolioImportRowStatus.INVALID].includes(row.status)) continue;
      if ([PortfolioImportRowStatus.NEEDS_ASSET_REVIEW, PortfolioImportRowStatus.READY, PortfolioImportRowStatus.SKIPPED, PortfolioImportRowStatus.VALID].includes(row.status)) {
        row.status = PortfolioImportRowStatus.SKIPPED;
        row.skipReason = skipReason;
        row.financialAssetKey = undefined;
      }
    }
  }

  private identityFromGroup(group: PortfolioImportAssetGroup): PortfolioImportAssetIdentity {
    return {
      brokerAssetName: group.brokerAssetName,
      brokerExchange: group.brokerExchange,
      brokerTicker: group.brokerTicker,
      currency: group.currency,
      isin: group.isin,
    };
  }

  /** The asset of each group that gets one. One the server doesn't have yet is created, when the provider knows it. */
  private async resolveAssets(input: ConfirmPortfolioImportAssetMappingsInput): Promise<Map<number, number>> {
    const session = await portfolioImportSessionService.getOwnedSession({ appuser: input.appuser, importSessionId: input.importSessionId, tenant: input.tenant });
    assertMappingsCanChange(session);
    const groups = await DI.em.find(PortfolioImportAssetGroup, { deletedAt: undefined, portfolioImportSessionKey: session });
    const groupById = new Map(groups.map((group) => [group.portfolioImportAssetGroupKey, group]));

    // The whole review is checked first: a provider is asked only for one that can be saved.
    const symbols = new Map<number, string>();
    const assetKeys = new Map<number, number>();
    for (const decision of input.decisions) {
      const group = groupById.get(decision.groupId);
      if (!group) throw new NotFoundError('Asset group not found');
      if (decision.action === 'use_candidate') {
        const candidate = await DI.em.findOne(PortfolioImportAssetCandidate, { deletedAt: undefined, portfolioImportAssetCandidateKey: decision.candidateId, portfolioImportAssetGroupKey: group });
        if (candidate?.portfolioImportAssetGroupKey.portfolioImportAssetGroupKey !== group.portfolioImportAssetGroupKey) throw new BadRequestError('Asset candidate not found for group');
        if (!candidate.symbol) throw new BadRequestError('Candidate symbol is required');
        symbols.set(decision.groupId, canonicalSymbol(candidate.symbol));
      } else if (decision.action === 'use_external_symbol') {
        if (decision.confirmedAssetId === undefined) {
          symbols.set(decision.groupId, canonicalSymbol(decision.symbol));
        } else {
          assertConfirmedAsset(decision.symbol, await findAsset(decision.confirmedAssetId), group);
          assetKeys.set(decision.groupId, decision.confirmedAssetId);
        }
      } else if (decision.action === 'use_existing_asset') {
        assetKeys.set(decision.groupId, (await findAsset(decision.financialAssetId)).financialAssetKey);
      }
    }

    if (symbols.size === 0) return assetKeys;
    const { resolveOrCreateFinancialAsset } = await import('./financial-asset.service');
    const keyBySymbol = new Map<string, number>();
    for (const [groupId, symbol] of symbols) {
      const key = keyBySymbol.get(symbol) ?? (await resolveOrCreateFinancialAsset(symbol, { skipStockSplitSync: true })).financialAssetKey;
      keyBySymbol.set(symbol, key);
      assetKeys.set(groupId, key);
    }
    // Without a search nobody was shown what the ticker stands for, so the ISIN is all there is to tell.
    for (const decision of input.decisions) {
      const group = groupById.get(decision.groupId);
      const key = assetKeys.get(decision.groupId);
      if (group && key !== undefined && !isConfirmed(decision)) assertSameIsin(await findAsset(key), group);
    }
    return assetKeys;
  }
}

function assertMappingsCanChange(session: PortfolioImportSession) {
  if (
    ![PortfolioImportSessionStatus.NEEDS_ASSET_REVIEW, PortfolioImportSessionStatus.PARTIAL, PortfolioImportSessionStatus.READY_TO_IMPORT].includes(session.status)
    || (session.status === PortfolioImportSessionStatus.PARTIAL && session.summaryJson?.['terminalKind'] !== undefined)
  ) {
    throw new ConflictError('Import session asset mappings cannot be changed');
  }
}

async function findAsset(financialAssetKey: number) {
  const asset = await DI.em.findOne(FinancialAsset, { deletedAt: undefined, financialAssetKey });
  if (!asset) throw new NotFoundError('Financial asset not found');
  return asset;
}

const canonicalSymbol = (symbol: string) => symbol.trim().toUpperCase();
const canonicalIsin = (isin: string | undefined) => isin?.trim().toUpperCase();

/** The asset the person was shown must be the one for the ticker, and not another security than the file's. */
function assertConfirmedAsset(symbol: string, asset: FinancialAsset, group: PortfolioImportAssetGroup) {
  if (canonicalSymbol(asset.symbol) !== canonicalSymbol(symbol)) throw new BadRequestError('The confirmed asset has another symbol');
  assertSameIsin(asset, group);
}

function assertSameIsin(asset: FinancialAsset, group: PortfolioImportAssetGroup) {
  const fileIsin = canonicalIsin(group.isin);
  const assetIsin = canonicalIsin(asset.isin);
  if (fileIsin && assetIsin && fileIsin !== assetIsin) {
    throw new UnprocessableEntityError('The asset has another ISIN than the file', ERROR_CODE.IMPORT_ASSET_ISIN_MISMATCH, { groupId: String(group.portfolioImportAssetGroupKey) });
  }
}

/**
 * Whether the person saw the security they chose, so that it may be used again for the next import.
 * A symbol without `confirmedAssetId` comes from the search results, except on a server that has no
 * search: there it is only what somebody typed.
 */
const isConfirmed = (decision: PortfolioImportAssetMappingDecision) =>
  decision.action !== 'use_external_symbol' || decision.confirmedAssetId !== undefined || marketData().has('search');

export default new PortfolioImportAssetMappingService();
