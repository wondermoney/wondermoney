import type { Job } from 'pg-boss';

import type { PortfolioCsvParsePreviewJobPayload } from '@app/jobs/portfolio-csv-parse-preview.queue';
import { PortfolioImportSessionStatus } from '@entity/PortfolioImportSession';
import { logImportReadFailure } from '@service/analytics/import-diagnostics';
import PortfolioCsvParsePreviewService from '@service/portfolio/portfolio-csv-parse-preview.service';
import portfolioImportSessionService from '@service/portfolio/portfolio-import-session.service';
import { scrubDatabaseError } from '@utils/database-error';
import logger from '@utils/logger';

export const handlePortfolioCsvParsePreviewJob = async (
  job: Job<PortfolioCsvParsePreviewJobPayload>,
  deps: { parsePreviewService?: Pick<PortfolioCsvParsePreviewService, 'parseImportSession'> } = {},
) => {
  const { importSessionId } = job.data;
  if (!Number.isSafeInteger(importSessionId) || importSessionId <= 0) return false;
  const parsePreviewService = deps.parsePreviewService ?? new PortfolioCsvParsePreviewService();

  try {
    return await parsePreviewService.parseImportSession({ importSessionId });
  } catch (error) {
    logger.error({ error: scrubDatabaseError(error), importSessionId, jobId: job.id }, 'Portfolio CSV parse preview worker failed');
    logImportReadFailure({ error, format: 'broker_csv', importSessionId, kind: 'portfolio' });
    try {
      await portfolioImportSessionService.markWorkerFailure({
        error,
        expectedStatus: PortfolioImportSessionStatus.PARSING,
        importSessionId,
        summaryKey: 'parseWorkerError',
      });
    } catch (markError) {
      logger.error({ error: scrubDatabaseError(error), importSessionId, jobId: job.id, markError: scrubDatabaseError(markError) }, 'Failed to mark portfolio CSV parse preview worker failure');
    }
    throw error;
  }
};
