import { describe, expect, it, vi } from 'vitest';

import { ANALYTICS_EVENTS, createCatalogueCapture } from '../../lib/analytics';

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
