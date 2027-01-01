import { useMutation } from "@tanstack/react-query";

import api from "../api";
import type { AiNotUsedReason } from "../errors";

/** Which column holds each field, by position, and how its dates and amounts are written. */
export interface StatementColumns {
  date?: number;
  description?: number;
  amount?: number;
  debit?: number;
  credit?: number;
  direction?: number;
  currency?: number;
  balance?: number;
  reference?: number;
}

export interface StatementMapping {
  columns: StatementColumns;
  dateFormat: "DMY" | "MDY" | "YMD";
  decimalSeparator: "." | ",";
  headerRowIndex: number;
  invertAmounts: boolean;
}

/**
 * How the file was read: by the bank's own parser, by its column names, by
 * the model, with the columns the person picked, or not at all (`none`, when
 * the person has to pick them).
 */
export type StatementSource = "bank" | "columns" | "model" | "person" | "none";

export interface StatementPreview {
  /** With `source` `none`: why AI was not asked for the columns, when it would have been. */
  aiNotUsedReason?: AiNotUsedReason;
  /** Every date could be day first or month first; `mapping.dateFormat` is the order used. */
  ambiguousDateFormat: boolean;
  ambiguousDecimalSeparator?: boolean;
  ambiguousDirection?: boolean;
  bankName?: string;
  firstDate?: string;
  /** The format the import reads the file with, by its content. Absent on an older server. */
  format?: string;
  headers: string[];
  invalidRows: number;
  lastDate?: string;
  /** Absent when the bank's parser, or the WonderMoney CSV template's, read the file. Incomplete when `source` is `none`. */
  mapping?: StatementMapping;
  sample: {
    amount: number;
    currency: string;
    date: string;
    description: string;
  }[];
  source: StatementSource;
  totalRows: number;
}

export interface PreviewAccountCsvImportRequest {
  accountId: string | number;
  key: string;
  mapping?: StatementMapping;
}

const usePreviewAccountCsvImport = () =>
  useMutation({
    mutationFn: ({ accountId, key, mapping }: PreviewAccountCsvImportRequest) =>
      api.post<StatementPreview>(
        `/v1/account/${accountId}/transaction/import/preview`,
        { key, ...(mapping ? { mapping } : {}) },
      ),
  });

export default usePreviewAccountCsvImport;
