import { describe, expect, it } from 'vitest';

import { acceptLanguageLocale } from '@service/auth/sign-up-locale';

describe('acceptLanguageLocale', () => {
  it.each([
    ['pt-PT', 'pt'],
    ['pt', 'pt'],
    ['es', 'es'],
    ['es-419', 'es'],
    ['en', 'en'],
    ['EN-GB', 'en'],
    ['pt_PT', 'pt'],
    ['es;q=0.9, en;q=0.8', 'es'],
    ['pt-PT,pt;q=0.9,en;q=0.8', 'pt'],
    ['it-IT', 'it'],
    ['it-CH,it;q=0.9', 'it'],
    ['fr-FR', 'fr'],
    ['fr, es;q=0.9', 'fr'],
    ['de-DE', 'de'],
    ['de-CH, fr;q=0.9', 'de'],
  ])('reads %s as %s', (header, locale) => {
    expect(acceptLanguageLocale(header)).toBe(locale);
  });

  it.each([[undefined], [null], [''], ['nl-NL'], ['*'], ['nl, es;q=0.9'], ['ptx']])(
    'names no locale for %s',
    (header) => {
      expect(acceptLanguageLocale(header)).toBeUndefined();
    },
  );
});
