import type { Request, Response } from 'express';

import { sendCsv } from '@service/reports/csv';
import {
  buildNetWorthHistoryCsv,
  getNetWorthHistoryReport as getNetWorthHistoryReportData,
  type NetWorthHistoryReportInput,
  toReportRow,
} from '@service/reports/netWorthHistory.service';
import { zParse } from '@validators/parser';
import { netWorthHistoryReportQuerySchema, type ReportFilters, reportsQuerySchema } from '@validators/reports';

/** Leaves out the months known only in part unless the request asks for them (`netWorthHistoryReportQuerySchema`). */
export async function getNetWorthHistoryReport(req: Request, res: Response) {
  if (!req.user || !req.tenant) throw new Error('User not found');
  const { query: { includeIncomplete, ...filters } } = await zParse(netWorthHistoryReportQuerySchema, req);
  const { currencyCode, data } = await getNetWorthHistoryReportData({ filters: requestedFilters(req, filters), tenant: req.tenant, user: req.user });
  return res.json({ currencyCode, data: (includeIncomplete ? data : data.filter((row) => row.isComplete)).map(toReportRow), filters, generatedAt: new Date().toISOString() });
}

/** Every month, each saying in its own column whether it is complete. */
export async function getNetWorthHistoryReportCsv(req: Request, res: Response) {
  if (!req.user || !req.tenant) throw new Error('User not found');
  const { query } = await zParse(reportsQuerySchema, req);
  const report = await getNetWorthHistoryReportData({ filters: requestedFilters(req, query), tenant: req.tenant, user: req.user });
  return sendCsv(res, 'net-worth-history.csv', buildNetWorthHistoryCsv(report));
}

/**
 * The filters as the request named them: the schema fills in a default time zone, and the history
 * reads the end of a range in UTC unless the caller said which calendar its days are on.
 */
function requestedFilters(req: Request, filters: ReportFilters): NetWorthHistoryReportInput['filters'] {
  return req.query['timezone'] === undefined ? { ...filters, timezone: undefined } : filters;
}
