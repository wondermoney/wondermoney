import type { JobWithMetadata } from 'pg-boss';

import type { PortfolioCsvParsePreviewJobPayload } from '@app/jobs/portfolio-csv-parse-preview.queue';
import { PortfolioImportSessionStatus } from '@entity/PortfolioImportSession';
import { SpreadsheetBusyError } from '@service/account/csv-upload-boundary.service';
import { logImportReadFailure } from '@service/analytics/import-diagnostics';
import PortfolioCsvParsePreviewService from '@service/portfolio/portfolio-csv-parse-preview.service';
import portfolioImportSessionService from '@service/portfolio/portfolio-import-session.service';
import { scrubDatabaseError } from '@utils/database-error';
import logger from '@utils/logger';

export const handlePortfolioCsvParsePreviewJob = async (
  job: JobWithMetadata<PortfolioCsvParsePreviewJobPayload>,
  deps: { parsePreviewService?: Pick<PortfolioCsvParsePreviewService, 'parseImportSession'> } = {},
) => {
  const { importSessionId } = job.data;
  if (!Number.isSafeInteger(importSessionId) || importSessionId <= 0) return false;
  const parsePreviewService = deps.parsePreviewService ?? new PortfolioCsvParsePreviewService();

  try {
    return await parsePreviewService.parseImportSession({ importSessionId });
  } catch (error) {
    const busy = error instanceof SpreadsheetBusyError;
    if (busy && job.retryCount < job.retryLimit) throw error;
    if (!busy) logger.error({ error: scrubDatabaseError(error), importSessionId, jobId: job.id }, 'Portfolio CSV parse preview worker failed');
    try {
      const marked = await portfolioImportSessionService.markWorkerFailure({
        error,
        expectedStatus: PortfolioImportSessionStatus.PARSING,
        importSessionId,
        summaryKey: 'parseWorkerError',
      });
      // Only the attempt that ended the read: a retry finds the session already failed, and would log that instead.
      if (marked) logImportReadFailure({ error, format: 'broker_csv', importSessionId, kind: 'portfolio' });
      if (busy) return false;
    } catch (markError) {
      logger.error({ error: scrubDatabaseError(error), importSessionId, jobId: job.id, markError: scrubDatabaseError(markError) }, 'Failed to mark portfolio CSV parse preview worker failure');
    }
    throw error;
  }
};
