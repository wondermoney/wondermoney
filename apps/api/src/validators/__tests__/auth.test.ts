import { describe, expect, it } from 'vitest';

import { SupportedLanguages } from '@entity/Appuser';
import { authCallbackRequestSchema, mapRouteLocaleToEmailLanguage } from '@validators/auth';

describe('auth callback request boundary', () => {
  it('defaults a missing route locale to English', () => {
    // Given
    const request = { body: {} };

    // When
    const parsed = authCallbackRequestSchema.parse(request);

    // Then
    expect(parsed.body.locale).toBe('en');
    expect(mapRouteLocaleToEmailLanguage(parsed.body.locale)).toBe(SupportedLanguages.EN);
  });

  it.each([
    ['en', SupportedLanguages.EN],
    ['es', SupportedLanguages.ES],
    ['pt', SupportedLanguages.PT],
  ] as const)('maps route locale %s to supported email language %s', (locale, language) => {
    expect(mapRouteLocaleToEmailLanguage(locale)).toBe(language);
  });

  it('keeps a landing page route id', () => {
    const parsed = authCallbackRequestSchema.parse({ body: { landingSource: 'curatedPodcasts' } });

    expect(parsed.body.landingSource).toBe('curatedPodcasts');
  });

  // Analytics must never fail a signup: a malformed source is dropped, not a 400.
  it.each([
    'https://example.com',
    'tool-mortgage',
    'person@example.com',
    'x'.repeat(65),
    42,
  ])('drops a malformed landing source: %s', (landingSource) => {
    const parsed = authCallbackRequestSchema.parse({ body: { landingSource, locale: 'pt' } });

    expect(parsed.body).toEqual({ locale: 'pt' });
  });

  it.each(['ai_assistant', 'search', 'social', 'direct', 'other'])('keeps the referrer class %s', (referrerClass) => {
    const parsed = authCallbackRequestSchema.parse({ body: { referrerClass } });

    expect(parsed.body.referrerClass).toBe(referrerClass);
  });

  // Only the coarse class is accepted: a referrer URL, a hostname or a utm value is dropped,
  // never stored and never a 400.
  it.each([
    'https://chatgpt.com/',
    'chatgpt.com',
    'AI_ASSISTANT',
    'newsletter',
    '',
    7,
  ])('drops an unknown referrer class: %s', (referrerClass) => {
    const parsed = authCallbackRequestSchema.parse({ body: { locale: 'pt', referrerClass } });

    expect(parsed.body).toEqual({ locale: 'pt' });
  });

  it("keeps the website visitor's PostHog id", () => {
    const parsed = authCallbackRequestSchema.parse({ body: { landingVisitorId: '019d5d0b-d629-73b4-a00a-901f7c2392e9' } });

    expect(parsed.body.landingVisitorId).toBe('019d5d0b-d629-73b4-a00a-901f7c2392e9');
  });

  // Only an anonymous visitor's id (a UUID version 7, as posthog-js makes them) is accepted: an
  // account's id (version 4), an email or any other text is dropped, never stored and never a 400.
  it.each([
    'd429ca40-d20c-4c37-bfbd-f1dbaeced27a',
    '019D5D0B-D629-73B4-A00A-901F7C2392E9',
    'person@example.com',
    '019d5d0b-d629-73b4-a00a-901f7c2392e9 ',
    '',
    7,
  ])('drops a value that is not a visitor id: %s', (landingVisitorId) => {
    const parsed = authCallbackRequestSchema.parse({ body: { landingVisitorId, locale: 'pt' } });

    expect(parsed.body).toEqual({ locale: 'pt' });
  });
});
