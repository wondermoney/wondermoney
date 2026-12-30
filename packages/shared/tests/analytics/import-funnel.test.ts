import { describe, expect, it } from 'vitest';

import {
  type AnalyticsImportFormat,
  ImportFunnel,
  importReasonFromStatus,
  importReviewReason,
  type PortfolioImportSummaryCounts,
  recordPortfolioImportState,
  recordTransactionImportState,
} from '../../lib/analytics';

function funnel(options: { format?: AnalyticsImportFormat; kind?: 'portfolio' | 'transactions'; mapped?: boolean } = {}) {
  const events: [string, Record<string, unknown>][] = [];
  const subject = new ImportFunnel({
    format: 'statement',
    kind: 'transactions',
    ...options,
    send: (name, properties) => {
      events.push([name, properties]);
    },
  });
  return { events, subject, failures: () => events.filter(([name]) => name === 'import_failed').map(([, { reason, step }]) => [step, reason]), names: () => events.map(([name]) => name) };
}

const session = (status: string, overrides: Record<string, unknown> = {}) => ({ canRetry: false, errorCode: null, format: 'statement', status, ...overrides });

describe('ImportFunnel', () => {
  it('counts an explicit cancellation once, ignoring a late preview', () => {
    const { subject, events } = funnel({ kind: 'portfolio', format: 'broker_csv' });
    subject.started();
    subject.cancelled();
    recordPortfolioImportState(subject, { status: 'cancelled', summary: {} });
    recordPortfolioImportState(subject, { status: 'ready_to_import', summary: {} });
    expect(events).toEqual(['import_started', 'import_cancelled'].map((name) => [name, { kind: 'portfolio', format: 'broker_csv' }]));
  });

  it('sends the four events with the kind and format', () => {
    const { events, subject } = funnel({ format: 'ofx' });
    subject.started();
    subject.mapped();
    subject.reviewed();
    subject.failed({ reason: 'network' });
    const source = { kind: 'transactions', format: 'ofx' };
    expect(events).toEqual([
      ['import_started', source],
      ['import_mapped', source],
      ['import_reviewed', source],
      ['import_failed', { ...source, step: 'commit', reason: 'network' }],
    ]);
  });

  it('tells the same stop once until something goes through', () => {
    const { failures, subject } = funnel();
    subject.failed({ reason: 'network', step: 'review' });
    subject.failed({ reason: 'network', step: 'review' });
    subject.failed({ reason: 'conflict', step: 'review' });
    subject.failed({ reason: 'network', step: 'review' });
    expect(failures()).toEqual([['review', 'network'], ['review', 'conflict']]);
    subject.progressed();
    subject.failed({ reason: 'network', step: 'review' });
    expect(failures()).toHaveLength(3);
  });

  it('says nothing after the import ended', () => {
    const { events, subject } = funnel();
    subject.ended('unreadable', 'read');
    subject.ended('session_expired');
    subject.failed({ reason: 'network' });
    subject.mapped();
    expect(events).toHaveLength(1);
  });
});

describe('recordTransactionImportState', () => {
  it('maps the import once, however often its session is read', () => {
    const { events, subject } = funnel();
    for (const status of ['parsing', 'parsing', 'ready', 'ready', 'importing', 'succeeded', 'succeeded']) recordTransactionImportState(subject, session(status, { format: 'generic-csv' }));
    expect(events).toEqual([['import_mapped', { kind: 'transactions', format: 'generic-csv' }]]);
  });

  it.each([
    ['columns_not_found', 'columns_not_found'],
    ['rate_limited', 'rate_limited'],
    ['too_many_rows', 'too_many_rows'],
    ['too_many_columns', 'too_many_columns'],
    ['too_large', 'size_limit'],
    ['no_rows', 'empty_file'],
    ['not_ofx', 'unsupported_file'],
    ['account_access', 'access_denied'],
    ['a code of a newer API', 'unknown'],
  ])('never maps a file that ended with %s, and says why', (errorCode, reason) => {
    const { events, failures, subject } = funnel();
    recordTransactionImportState(subject, session('parsing'));
    recordTransactionImportState(subject, session('failed', { errorCode }));
    recordTransactionImportState(subject, session('failed', { errorCode }));
    expect(events).toHaveLength(1);
    expect(failures()).toEqual([['read', reason]]);
  });

  it('tells once that no row of a file that was read can be imported', () => {
    const { failures, names, subject } = funnel({ format: 'generic-csv' });
    const refused = session('ready', { counts: { duplicate: 0, invalid: 2, new: 0, possible_duplicate: 0 }, format: 'generic-csv' });
    recordTransactionImportState(subject, refused);
    recordTransactionImportState(subject, refused);
    expect(names()).toEqual(['import_mapped', 'import_failed']);
    expect(failures()).toEqual([['review', 'rows_rejected']]);
    const some = funnel();
    recordTransactionImportState(some.subject, session('ready', { counts: { duplicate: 1, invalid: 2, new: 0 } }));
    expect(some.failures()).toEqual([]);
  });

  it.each(['ready', 'needs_mapping'])('tells once that a file read has no transactions (%s)', (status) => {
    const { failures, names, subject } = funnel({ format: 'ofx' });
    const empty = session(status, { counts: { duplicate: 0, failed: 0, imported: 0, invalid: 0, new: 0, possible_duplicate: 0, skipped: 0 }, format: 'ofx' });
    recordTransactionImportState(subject, empty);
    recordTransactionImportState(subject, empty);
    expect(names()).toEqual(['import_mapped', 'import_failed']);
    expect(failures()).toEqual([['review', 'empty_file']]);
  });

  it('puts a commit that wrote nothing at the commit', () => {
    const { failures, subject } = funnel();
    recordTransactionImportState(subject, session('ready'));
    subject.reviewed();
    recordTransactionImportState(subject, session('failed'));
    expect(failures()).toEqual([['commit', 'rows_rejected']]);
  });

  it('tells access lost during the commit from access lost before the read, also when resumed', () => {
    const importing = funnel({ mapped: true });
    recordTransactionImportState(importing.subject, session('importing'));
    recordTransactionImportState(importing.subject, session('failed', { errorCode: 'account_access' }));
    const resumed = funnel({ mapped: true });
    recordTransactionImportState(resumed.subject, session('failed', { errorCode: 'account_access' }));
    for (const { events } of [importing, resumed]) expect(events).toEqual([['import_failed', { kind: 'transactions', format: 'statement', step: 'commit', reason: 'access_denied' }]]);
  });

  it('puts a second read that failed at the read', () => {
    const { failures, names, subject } = funnel({ format: 'qif' });
    recordTransactionImportState(subject, session('ready', { format: 'qif' }));
    recordTransactionImportState(subject, session('parsing', { format: 'qif' }));
    recordTransactionImportState(subject, session('failed', { errorCode: 'unreadable', format: 'qif' }));
    expect(names()).toEqual(['import_mapped', 'import_failed']);
    expect(failures()).toEqual([['read', 'unreadable']]);
  });

  it('tells a job that stopped once, and again after it was carried on', () => {
    const { failures, subject } = funnel({ mapped: true });
    recordTransactionImportState(subject, session('importing', { canRetry: true }));
    recordTransactionImportState(subject, session('importing', { canRetry: true }));
    expect(failures()).toEqual([['commit', 'timeout']]);
    subject.progressed();
    recordTransactionImportState(subject, session('importing', { canRetry: true }));
    expect(failures()).toHaveLength(2);
  });

  it('is silent on a cancelled import', () => {
    const { events, subject } = funnel();
    recordTransactionImportState(subject, session('cancelled'));
    expect(events).toEqual([]);
  });

  it('tells an expiry at the step it was left at, unless a refused request already did', () => {
    const left = funnel();
    recordTransactionImportState(left.subject, session('ready'));
    recordTransactionImportState(left.subject, session('expired'));
    expect(left.failures()).toEqual([['review', 'session_expired']]);

    const refused = funnel({ mapped: true });
    refused.subject.reviewed();
    refused.subject.failed({ reason: 'conflict' });
    recordTransactionImportState(refused.subject, session('expired'));
    expect(refused.failures()).toEqual([['commit', 'conflict']]);
  });
});

describe('recordPortfolioImportState', () => {
  const preview = (status: string, summary: PortfolioImportSummaryCounts = {}) => ({ status, summary });

  it('maps only once the columns are known', () => {
    const { names, subject } = funnel({ kind: 'portfolio', format: 'broker_csv' });
    for (const status of ['parsing', 'needs_column_mapping', 'needs_column_mapping']) recordPortfolioImportState(subject, preview(status));
    expect(names()).toEqual([]);
    for (const status of ['needs_asset_review', 'ready_to_import']) recordPortfolioImportState(subject, preview(status));
    expect(names()).toEqual(['import_mapped']);
  });

  it.each<[string, string, PortfolioImportSummaryCounts, string]>([
    ['an unreadable file', 'failed', { failureClass: 'empty_file' }, 'empty_file'],
    ['a class of a newer API', 'failed', { failureClass: 'something_new' }, 'unknown'],
    ['no supported asset', 'failed', { terminalKind: 'failed', unsupportedAssets: [{}] }, 'unsupported_assets'],
    ['columns that read no row', 'partial', { invalidRows: 12, readyRows: 0 }, 'rows_rejected'],
    ['only rows it already has', 'partial', { duplicateRows: 3, readyRows: 0 }, 'duplicates_only'],
  ])('does not map %s', (_case, status, summary, reason) => {
    const { failures, names, subject } = funnel({ kind: 'portfolio' });
    recordPortfolioImportState(subject, preview('needs_column_mapping'));
    recordPortfolioImportState(subject, preview(status, summary));
    recordPortfolioImportState(subject, preview(status, summary));
    expect(names()).toEqual(['import_failed']);
    expect(failures()).toEqual([['mapping', reason]]);
  });

  it('maps a partly readable file and a positions file held back for a decision', () => {
    for (const summary of [{ canConfirm: true, invalidRows: 2, readyRows: 5 }, { existingTradeSkippedRows: 4, readyRows: 0 }]) {
      const { names, subject } = funnel({ kind: 'portfolio' });
      recordPortfolioImportState(subject, preview('partial', summary));
      expect(names()).toEqual(['import_mapped']);
    }
  });

  it('puts an import that wrote nothing at the commit', () => {
    const { failures, subject } = funnel({ kind: 'portfolio', mapped: true });
    subject.reviewed();
    recordPortfolioImportState(subject, preview('failed', { duplicateRows: 2, terminalKind: 'duplicate_only' }));
    expect(failures()).toEqual([['commit', 'duplicates_only']]);
  });
});

describe('request reasons', () => {
  it('reads a status by the step it was refused at', () => {
    // The API names a file it could not read with a code; a plain refusal does not say.
    expect(importReasonFromStatus(400, 'read')).toBeUndefined();
    expect(importReasonFromStatus(400, 'mapping')).toBe('invalid_mapping');
    expect(importReasonFromStatus(400, 'commit')).toBeUndefined();
    expect(importReasonFromStatus(404, 'commit')).toBe('session_expired');
    expect(importReasonFromStatus(404, 'upload')).toBe('access_denied');
    expect(importReasonFromStatus(501, 'mapping')).toBe('feature_disabled');
    expect(importReasonFromStatus(503, 'upload')).toBe('server_error');
    expect(importReasonFromStatus(undefined, 'read')).toBeUndefined();
  });

  it('puts a refusal past the expiry down to it', () => {
    const now = new Date('2026-12-23T10:00:00Z');
    expect(importReviewReason('conflict', '2026-12-23T09:00:00Z', now)).toBe('session_expired');
    expect(importReviewReason('conflict', '2026-12-24T09:00:00Z', now)).toBe('conflict');
    expect(importReviewReason('network', '2026-12-23T09:00:00Z', now)).toBe('network');
  });
});
