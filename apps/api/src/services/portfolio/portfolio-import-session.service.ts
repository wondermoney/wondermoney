import { type EntityManager, LockMode } from '@mikro-orm/core';

import { DI } from '@app/database/di';
import { TENANT_FILTER } from '@app/database/filters/tenant-filter';
import type { Appuser } from '@entity/Appuser';
import { FinancialBroker } from '@entity/FinancialBroker';
import { Portfolio } from '@entity/Portfolio';
import { PortfolioImportRow, PortfolioImportRowStatus } from '@entity/PortfolioImportRow';
import { PortfolioImportSession, PortfolioImportSessionStatus, PortfolioImportSessionType } from '@entity/PortfolioImportSession';
import { SpreadsheetBusyError } from '@service/account/csv-upload-boundary.service';
import { ConflictError, NotFoundError } from '@utils/errors';

import { WORKER_FAILURE } from './portfolio-import-failures';

const PORTFOLIO_IMPORT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface CreateDraftPortfolioImportRowsInput {
  appuser: Appuser;
  importSessionId: number;
  rows: {
    failureReason?: string;
    internalTransactionId?: string;
    normalizedJson?: Record<string, unknown>;
    rawJson: Record<string, unknown>;
    rowNumber: number;
    skipReason?: string;
    status?: PortfolioImportRowStatus;
  }[];
  tenant: { tenantKey: number };
}

export interface CreatePortfolioImportSessionInput {
  appuser: Appuser;
  brokerId?: number;
  columnMappingJson?: Record<string, unknown>;
  correlationId: string;
  expiresAt?: Date;
  importType?: PortfolioImportSessionType;
  objectEtag?: string;
  portfolioId: number;
  s3Bucket: string;
  s3Key: string;
  summaryJson?: Record<string, unknown>;
  tenant: { tenantKey: number };
}

export interface GetOwnedPortfolioImportSessionInput {
  appuser: Appuser;
  importSessionId: number;
  tenant: { tenantKey: number };
}

export interface MarkPortfolioImportSessionWorkerFailureInput {
  error: unknown;
  expectedStatus: PortfolioImportSessionStatus;
  importSessionId: number;
  summaryKey: 'importWorkerError' | 'parseWorkerError';
}

export interface UpdatePortfolioImportSessionStatusInput {
  appuser: Appuser;
  importSessionId: number;
  status: PortfolioImportSessionStatus;
  summaryJson?: Record<string, unknown>;
  tenant: { tenantKey: number };
}

interface GetOwnedPortfolioImportSessionOptions {
  em?: EntityManager;
  lockMode?: LockMode;
}

class PortfolioImportSessionService {
  async createDraftRows(input: CreateDraftPortfolioImportRowsInput): Promise<PortfolioImportRow[]> {
    const session = await this.getOwnedSession(input);
    const rows = input.rows.map((row) => Object.assign(new PortfolioImportRow(), {
      failureReason: row.failureReason,
      internalTransactionId: row.internalTransactionId,
      normalizedJson: row.normalizedJson,
      portfolioImportSessionKey: session,
      rawJson: row.rawJson,
      rowNumber: row.rowNumber,
      skipReason: row.skipReason,
      status: row.status ?? PortfolioImportRowStatus.VALID,
    }));

    await DI.em.persist(rows).flush();
    return rows;
  }

  async createSession(input: CreatePortfolioImportSessionInput): Promise<PortfolioImportSession> {
    // Any household member may import into any of the household's portfolios. The session
    // itself stays the importer's own (`getOwnedSession`).
    const portfolio = await DI.em.findOne(Portfolio, {
      closedAt: undefined,
      deletedAt: undefined,
      portfolioKey: input.portfolioId,
      tenantKey: input.tenant,
    }, { populate: ['portfolioOwnerAppuserKey', 'tenantKey'] });

    if (!portfolio) throw new NotFoundError('Portfolio not found');
    const broker = input.brokerId === undefined ? undefined : await DI.em.findOne(FinancialBroker, {
      financialBrokerKey: input.brokerId,
    });
    if (input.brokerId !== undefined && !broker) throw new NotFoundError('Broker not found');

    const session = Object.assign(new PortfolioImportSession(), {
      appuserKey: input.appuser,
      columnMappingJson: input.columnMappingJson,
      correlationId: input.correlationId,
      expiresAt: input.expiresAt ?? new Date(Date.now() + PORTFOLIO_IMPORT_SESSION_TTL_MS),
      financialBrokerKey: broker,
      importType: input.importType ?? PortfolioImportSessionType.TRADES,
      objectEtag: input.objectEtag,
      portfolioKey: portfolio,
      s3Bucket: input.s3Bucket,
      s3Key: input.s3Key,
      status: PortfolioImportSessionStatus.WAITING_FOR_UPLOAD,
      summaryJson: input.summaryJson,
      tenantKey: portfolio.tenantKey,
    });

    await DI.em.persist(session).flush();
    return session;
  }

  async getOwnedSession(input: GetOwnedPortfolioImportSessionInput, options: GetOwnedPortfolioImportSessionOptions = {}): Promise<PortfolioImportSession> {
    const populate = ['portfolioKey', 'tenantKey', 'financialBrokerKey'] as const;
    const em = options.em ?? DI.em;
    const session = await em.findOne(PortfolioImportSession, {
      appuserKey: input.appuser,
      deletedAt: undefined,
      portfolioImportSessionKey: input.importSessionId,
      tenantKey: input.tenant,
    }, options.lockMode === undefined ? { populate } : {
      // The tenant filter joins the portfolio, and the lock would take it too. The session is already
      // asked for by its household and the person who started it.
      filters: { [TENANT_FILTER]: false },
      lockMode: options.lockMode,
      refresh: true,
    });

    if (!session) throw new NotFoundError('Import session not found');
    // Loaded apart: `populate` beside a `lockMode` locks the household and the portfolio as well, with
    // either loading strategy, and that holds up every write in them.
    return options.lockMode === undefined ? session : em.populate(session, populate);
  }

  isExpired(session: Pick<PortfolioImportSession, 'expiredAt' | 'expiresAt'>) {
    return Boolean(session.expiredAt) || Boolean(session.expiresAt && session.expiresAt.getTime() <= Date.now());
  }

  async markWorkerFailure(input: MarkPortfolioImportSessionWorkerFailureInput): Promise<boolean> {
    return DI.em.transactional(async (em) => {
      const session = await em.findOne(PortfolioImportSession, {
        deletedAt: undefined,
        portfolioImportSessionKey: input.importSessionId,
      }, { lockMode: LockMode.PESSIMISTIC_WRITE });

      if (session?.status !== input.expectedStatus) return false;

      session.status = PortfolioImportSessionStatus.FAILED;
      session.summaryJson = {
        ...(session.summaryJson ?? {}),
        ...(input.error instanceof SpreadsheetBusyError
          ? { readFailure: 'rate_limited' }
          : { [input.summaryKey]: { code: 'WORKER_FAILED', message: WORKER_FAILURE } }),
        status: PortfolioImportSessionStatus.FAILED,
      };

      await em.persist(session).flush();
      return true;
    }, { clear: true });
  }

  /**
   * Saves what was worked out for an import without its lock (a file read, a model's answer, an asset
   * search), unless the import has moved on from `status` since: then it saves nothing and says so.
   */
  async saveIfStill(session: PortfolioImportSession, status: PortfolioImportSessionStatus, entities: object[]): Promise<void> {
    try {
      await DI.em.transactional(async (em) => {
        // The status alone, and not onto `session`, which has the changes to save.
        const stored = await em.getConnection().execute<{ status: PortfolioImportSessionStatus }>(
          'select status from portfolio_import_session where portfolio_import_session_key = ? and tenant_key = ? and appuser_key = ? and deleted_at is null for update',
          [session.portfolioImportSessionKey, session.tenantKey.tenantKey, session.appuserKey.appuserKey],
          'get',
          em.getTransactionContext(),
        ) as undefined | { status: PortfolioImportSessionStatus };
        if (stored?.status !== status) throw new ConflictError('Import session has moved on');
        await em.persist(entities).flush();
      });
    } catch (error) {
      // What could not be saved must not go out with the request's next write.
      DI.em.clear();
      throw error;
    }
  }

  async updateSessionStatus(input: UpdatePortfolioImportSessionStatusInput): Promise<PortfolioImportSession> {
    const session = await this.getOwnedSession(input);
    session.status = input.status;
    if (input.summaryJson !== undefined) session.summaryJson = input.summaryJson;
    await DI.em.persist(session).flush();
    return session;
  }
}

export default new PortfolioImportSessionService();
