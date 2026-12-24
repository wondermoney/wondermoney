import type { Request, Response } from 'express';

import { sendCsv } from '@service/reports/csv';
import {
  buildNetWorthHistoryCsv,
  getNetWorthHistoryReport as getNetWorthHistoryReportData,
  type NetWorthHistoryReportInput,
} from '@service/reports/netWorthHistory.service';
import { zParse } from '@validators/parser';
import { type ReportFilters, reportsQuerySchema } from '@validators/reports';

/**
 * The filters as the request named them: the schema fills in a default time zone, and the history
 * reads the end of a range in UTC unless the caller said which calendar its days are on.
 */
export async function getNetWorthHistoryReport(req: Request, res: Response) {
  if (!req.user || !req.tenant) throw new Error('User not found');
  const { query } = await zParse(reportsQuerySchema, req);
  const { currencyCode, data } = await getNetWorthHistoryReportData({ filters: requestedFilters(req, query), tenant: req.tenant, user: req.user });
  return res.json({ currencyCode, data, filters: query, generatedAt: new Date().toISOString() });
}

export async function getNetWorthHistoryReportCsv(req: Request, res: Response) {
  if (!req.user || !req.tenant) throw new Error('User not found');
  const { query } = await zParse(reportsQuerySchema, req);
  const report = await getNetWorthHistoryReportData({ filters: requestedFilters(req, query), tenant: req.tenant, user: req.user });
  return sendCsv(res, 'net-worth-history.csv', buildNetWorthHistoryCsv(report));
}

function requestedFilters(req: Request, filters: ReportFilters): NetWorthHistoryReportInput['filters'] {
  return req.query['timezone'] === undefined ? { ...filters, timezone: undefined } : filters;
}
