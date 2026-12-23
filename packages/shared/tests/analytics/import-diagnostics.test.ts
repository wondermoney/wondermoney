import { describe, expect, it, vi } from 'vitest';

import {
  ANALYTICS_EVENTS,
  analyticsImportRowRange,
  createCatalogueCapture,
} from '../../lib/analytics';

describe.each(['web', 'mobile'] as const)(
  'import diagnostics from %s',
  (surface) => {
    it('accepts legacy producers and additive diagnostics together', () => {
      const sink = vi.fn();
      const capture = createCatalogueCapture(ANALYTICS_EVENTS, surface, sink);
      capture('import_failed', { kind: 'portfolio', step: 'upload' });
      capture('import_failed', {
        kind: 'transactions',
        format: 'pdf',
        step: 'upload',
        phase: 'presign',
        reason: 'verification_required',
      });
      expect(sink.mock.calls).toEqual([
        ['import_failed', { kind: 'portfolio', step: 'upload' }],
        [
          'import_failed',
          {
            kind: 'transactions',
            format: 'pdf',
            step: 'upload',
            phase: 'presign',
            reason: 'verification_required',
          },
        ],
      ]);
    });

    it.each([
      'verification_required',
      'size_limit',
      'allowance_exhausted',
      'rate_limited',
      'storage',
      'network',
      'unknown',
    ] as const)('still accepts %s from an installed app', (reason) => {
      const sink = vi.fn();
      const capture = createCatalogueCapture(ANALYTICS_EVENTS, surface, sink);
      const properties = { kind: 'transactions', step: 'read', reason } as const;
      capture('import_failed', properties);
      expect(sink).toHaveBeenCalledWith('import_failed', properties);
    });

    it('accepts why a file stopped, at the step that stopped it', () => {
      const sink = vi.fn();
      const capture = createCatalogueCapture(ANALYTICS_EVENTS, surface, sink);
      const properties = {
        kind: 'transactions',
        format: 'statement',
        step: 'read',
        reason: 'too_many_columns',
      } as const;
      capture('import_failed', properties);
      expect(sink).toHaveBeenCalledWith('import_failed', properties);
    });

    it.each([
      { reason: 'private.pdf' },
      { phase: 'https://storage.example/private' },
      { fileName: 'private.pdf' },
      { data: 'statement bytes' },
      { url: 'https://storage.example/private' },
      { amount: 100 },
      { message: 'private account balance' },
      { sessionId: 'private-session' },
    ])('drops unallowlisted data at the runtime boundary', (extra) => {
      const sink = vi.fn();
      const capture = createCatalogueCapture(
        ANALYTICS_EVENTS,
        surface,
        sink,
      ) as (event: string, properties: Record<string, unknown>) => void;
      capture('import_failed', {
        kind: 'transactions',
        step: 'upload',
        phase: 'file_put',
        reason: 'unknown',
        ...extra,
      });
      expect(sink).not.toHaveBeenCalled();
    });
  },
);

describe('import_committed from the server', () => {
  const send = (extra: Record<string, unknown>) => {
    const sink = vi.fn();
    const capture = createCatalogueCapture(
      ANALYTICS_EVENTS,
      'server',
      sink,
    ) as (event: string, properties: Record<string, unknown>) => void;
    capture('import_committed', {
      kind: 'transactions',
      format: 'ofx',
      result: 'partial',
      ...extra,
    });
    return sink;
  };

  it('is accepted with and without what failed', () => {
    expect(send({})).toHaveBeenCalledOnce();
    expect(
      send({ failed_rows: '2_9', failure_class: 'invalid_date' }),
    ).toHaveBeenCalledOnce();
  });

  it.each([
    { failed_rows: 7 },
    { failed_rows: '7' },
    { failure_class: 'Currency not found: XYZ' },
    { failure_detail: 'private' },
  ])('refuses %o', (extra) => {
    expect(send(extra)).not.toHaveBeenCalled();
  });
});

it.each([
  [0, '0'],
  [1, '1'],
  [2, '2_9'],
  [9, '2_9'],
  [10, '10_49'],
  [49, '10_49'],
  [50, '50_plus'],
  [9999, '50_plus'],
] as const)('gives %i rows as the range %s', (count, range) => {
  expect(analyticsImportRowRange(count)).toBe(range);
});
