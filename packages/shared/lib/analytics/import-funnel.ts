import {
  ANALYTICS_IMPORT_FAILURE_REASONS,
  analyticsImportFormat,
  type AnalyticsEventProperties,
  type AnalyticsImportFailureReason,
  type AnalyticsImportFormat,
} from './catalogue';

/**
 * What the web and mobile clients say about one import: `import_started`, `import_mapped`,
 * `import_reviewed` and `import_failed`. Both read the same sessions from the API, so what counts as
 * a stop, its step and its reason are decided here once. Only fixed classifications go in or out.
 */

type Failure = AnalyticsEventProperties<'import_failed'>;
type ImportStep = Failure['step'];

type ImportEventName = 'import_cancelled' | 'import_failed' | 'import_mapped' | 'import_reviewed' | 'import_started';

/** The client's capture function: web's `track`, mobile's `captureAnalyticsEvent`. */
export type SendImportEvent = (
  ...event: { [Name in ImportEventName]: [name: Name, properties: AnalyticsEventProperties<Name>] }[ImportEventName]
) => void;

/** One import, from the file chosen to its end. Keep the same one for as long as the import lasts. */
export class ImportFunnel {
  private format: AnalyticsImportFormat | undefined;
  private isMapped: boolean;
  private isOver = false;
  private readonly kind: Failure['kind'];
  private readonly send: SendImportEvent;
  private step: ImportStep;
  /** The stops told since something last went through: polling and new tries repeat them. */
  private readonly told = new Set<string>();

  constructor({
    format,
    kind,
    mapped = false,
    send,
  }: {
    format?: AnalyticsImportFormat;
    kind: Failure['kind'];
    /** `import_mapped` was already sent: an import resumed after it was read. */
    mapped?: boolean;
    send: SendImportEvent;
  }) {
    this.format = format;
    this.kind = kind;
    this.isMapped = mapped;
    this.send = send;
    this.step = mapped ? 'review' : 'upload';
  }

  /** Where the import is now: the step a failure belongs to unless it names its own. */
  get current(): ImportStep {
    return this.step;
  }

  /** Nothing is told after it: importing the same file again is a new import. */
  get hasEnded(): boolean {
    return this.isOver;
  }

  get wasMapped(): boolean {
    return this.isMapped;
  }

  started(): void {
    this.send('import_started', this.source());
  }

  cancelled(): void {
    if (this.isOver || this.step === 'commit') return;
    this.isOver = true;
    this.send('import_cancelled', this.source());
  }

  /** The API reads the file's format from its content; one this build does not know changes nothing. */
  readAs(format: unknown): void {
    this.format = analyticsImportFormat(format) ?? this.format;
  }

  moveTo(step: ImportStep): void {
    this.step = step;
  }

  /** The file is read and its columns are known. Sent once per import. */
  mapped(): void {
    if (this.step === 'upload' || this.step === 'read' || this.step === 'mapping') this.step = 'review';
    if (this.isMapped || this.isOver) return;
    this.isMapped = true;
    this.told.clear();
    this.send('import_mapped', this.source());
  }

  /** The person asked to import. */
  reviewed(): void {
    this.step = 'commit';
    this.send('import_reviewed', this.source());
  }

  /** A request of the person's went through, so the same stop after it is a new one. */
  progressed(): void {
    this.told.clear();
  }

  /** The import stopped, though the person may try again. The same stop is told once. */
  failed({ phase, reason, step = this.step }: { phase?: Failure['phase']; reason: AnalyticsImportFailureReason; step?: ImportStep }): void {
    const key = `${step}:${phase ?? ''}:${reason}`;
    if (this.isOver || this.told.has(key)) return;
    this.told.add(key);
    this.send('import_failed', { ...this.source(), step, ...(phase ? { phase } : {}), reason });
  }

  /** The import ended; with a reason, because it failed. Nothing is told after it. */
  ended(reason?: AnalyticsImportFailureReason, step: ImportStep = this.step): void {
    if (this.isOver) return;
    // A request refused because the import had expired already said so.
    const alreadyTold = reason === 'session_expired' && [...this.told].some((key) => key.endsWith(':conflict') || key.endsWith(':session_expired'));
    if (reason && !alreadyTold) this.failed({ reason, step });
    this.isOver = true;
  }

  private source() {
    return { kind: this.kind, ...(this.format ? { format: this.format } : {}) };
  }
}

/** The API's fixed codes for a file it could not read: a session's `errorCode`, or the preview's error `code`. */
const REASON_BY_READ_CODE: ReadonlyMap<unknown, AnalyticsImportFailureReason> = new Map([
  ['account_access', 'access_denied'],
  ['columns_not_found', 'columns_not_found'],
  ['doctype', 'unsupported_file'],
  ['extraction_failed', 'extraction_failed'],
  ['import_file_columns_not_found', 'columns_not_found'],
  ['import_file_too_large', 'size_limit'],
  ['import_file_too_many_columns', 'too_many_columns'],
  ['import_file_too_many_rows', 'too_many_rows'],
  ['import_file_unavailable', 'storage'],
  ['import_file_unreadable', 'unreadable'],
  ['import_file_unsupported', 'unsupported_file'],
  ['mixed_number_formats', 'mixed_number_formats'],
  ['no_rows', 'empty_file'],
  ['not_camt053', 'unsupported_file'],
  ['not_ofx', 'unsupported_file'],
  ['not_qif', 'unsupported_file'],
  ['rate_limited', 'rate_limited'],
  ['too_large', 'size_limit'],
  ['too_many_columns', 'too_many_columns'],
  ['too_many_pages', 'too_many_pages'],
  ['too_many_rows', 'too_many_rows'],
  ['unreadable', 'unreadable'],
]);

export function importReasonFromReadCode(code: unknown): AnalyticsImportFailureReason | undefined {
  return REASON_BY_READ_CODE.get(code);
}

/**
 * Why a request of the import was refused, by its HTTP status and the step it belongs to. Undefined
 * when the status does not say.
 */
export function importReasonFromStatus(status: number | undefined, step: ImportStep): AnalyticsImportFailureReason | undefined {
  if (status === undefined) return undefined;
  if (status === 400 || status === 422) {
    // Only the columns can be wrong there. A file the API could not read has a code of its own; without
    // one the cause is not known, and neither is it for an API older than those codes.
    return step === 'mapping' ? 'invalid_mapping' : undefined;
  }
  // A staged import that is gone was deleted after it expired; before that, it is the account that is out of reach.
  if (status === 404) return step === 'upload' || step === 'read' ? 'access_denied' : 'session_expired';
  if (status === 401 || status === 403) return 'access_denied';
  if (status === 409) return 'conflict';
  if (status === 410) return 'session_expired';
  if (status === 413) return 'size_limit';
  if (status === 429) return 'rate_limited';
  if (status === 501) return 'feature_disabled';
  return status >= 500 ? 'server_error' : undefined;
}

/** A refusal of a staged import that is past its expiry is about that, whatever its status says. */
export function importReviewReason(reason: AnalyticsImportFailureReason, expiresAt: null | string | undefined, now: Date = new Date()): AnalyticsImportFailureReason {
  return reason === 'conflict' && expiresAt && Date.parse(expiresAt) <= now.getTime() ? 'session_expired' : reason;
}

/** Tells what a staged transaction import's status means. Safe to call on every read of the session. */
export function recordTransactionImportState(
  funnel: ImportFunnel,
  session: { canRetry: boolean; counts?: Partial<Record<string, number>>; errorCode: null | string; format: string; status: string },
): void {
  funnel.readAs(session.format);
  switch (session.status) {
    case 'cancelled':
      funnel.ended();
      return;
    case 'expired':
      funnel.ended('session_expired', funnel.wasMapped ? 'review' : 'read');
      return;
    case 'failed': {
      // Only a file that could not be read, or an account out of reach, leaves a code.
      if (!session.errorCode) {
        funnel.mapped();
        funnel.ended('rows_rejected', 'commit');
        return;
      }
      const lostWhileImporting = funnel.current === 'commit' || (funnel.wasMapped && session.errorCode === 'account_access' && funnel.current !== 'read');
      funnel.ended(importReasonFromReadCode(session.errorCode) ?? 'unknown', lostWhileImporting ? 'commit' : 'read');
      return;
    }
    case 'importing':
      funnel.mapped();
      funnel.moveTo('commit');
      // Its job stopped without ending it.
      if (session.canRetry) funnel.failed({ reason: 'timeout' });
      return;
    case 'needs_mapping':
    case 'ready': {
      funnel.mapped();
      if (!session.counts) return;
      // Read, but with no transaction in it (a file with only a balance), or none that could be read.
      const rows = Object.values(session.counts).reduce<number>((sum, count) => sum + (count ?? 0), 0);
      if (rows === 0) funnel.failed({ reason: 'empty_file', step: 'review' });
      else if (session.counts.invalid === rows) funnel.failed({ reason: 'rows_rejected', step: 'review' });
      return;
    }
    case 'parsing':
      funnel.moveTo('read');
      if (session.canRetry) funnel.failed({ reason: 'timeout' });
      return;
    case 'partial':
    case 'succeeded':
      funnel.mapped();
      funnel.ended();
      return;
    default:
  }
}

export interface PortfolioImportSummaryCounts {
  canConfirm?: boolean;
  duplicateRows?: number;
  existingTradeSkippedRows?: number;
  failedRows?: number;
  /** Why the API could not read the file or finish the import; absent on an older API. */
  failureClass?: string;
  importedRows?: number;
  invalidRows?: number;
  needsAssetReviewRows?: number;
  readyRows?: number;
  skippedRows?: number;
  terminalKind?: string;
  unsupportedAssets?: readonly unknown[];
}

function portfolioStopReason(summary: PortfolioImportSummaryCounts): AnalyticsImportFailureReason {
  const stated = ANALYTICS_IMPORT_FAILURE_REASONS.find((reason) => reason === summary.failureClass);
  if (stated) return stated;
  if (summary.failedRows) return 'rows_rejected';
  if (summary.terminalKind === 'duplicate_only') return 'duplicates_only';
  if (summary.unsupportedAssets?.length) return 'unsupported_assets';
  if (summary.invalidRows) return 'rows_rejected';
  if (summary.duplicateRows) return 'duplicates_only';
  // Every row was left out as not a trade.
  return summary.skippedRows ? 'rows_rejected' : 'unknown';
}

/** Tells what a portfolio import's status means. Safe to call on every read of its preview. */
export function recordPortfolioImportState(funnel: ImportFunnel, preview: { status: string; summary: PortfolioImportSummaryCounts }): void {
  const { status, summary } = preview;
  switch (status) {
    case 'cancelled':
      funnel.cancelled();
      return;
    case 'succeeded':
      funnel.ended();
      return;
    case 'expired':
      funnel.ended('session_expired');
      return;
    case 'failed':
      funnel.ended(portfolioStopReason(summary));
      return;
    case 'importing':
      funnel.moveTo('commit');
      return;
    case 'needs_asset_review':
    case 'ready_to_import':
      funnel.mapped();
      return;
    case 'needs_column_mapping':
      funnel.moveTo('mapping');
      return;
    case 'partial': {
      if (summary.importedRows) {
        funnel.ended();
        return;
      }
      // Read, but with no row left to import or to decide on: there is nothing to review.
      const nothingLeft = !summary.canConfirm && !summary.readyRows && !summary.needsAssetReviewRows && !summary.existingTradeSkippedRows;
      if (nothingLeft && !funnel.wasMapped) funnel.failed({ reason: portfolioStopReason(summary) });
      else funnel.mapped();
      return;
    }
    default:
  }
}
