import { uiTranslations } from 'fumadocs-ui/i18n';
import { describe, expect, it } from 'vitest';
import { getI18nProvider, uiKeys } from './i18n';

describe('the interface strings', () => {
  it('use names Fumadocs has, so an upgrade that renames one does not bring back English', () => {
    const known = uiTranslations().keys as readonly string[];
    expect(Object.values(uiKeys).filter((key) => !known.includes(key))).toEqual([]);
  });

  it('reach the interface in each language', () => {
    const search = (locale: string) => getI18nProvider(locale).translations?.[uiKeys.search];
    expect([search('pt'), search('es'), search('it'), search('de'), search('fr')]).toEqual([
      'Pesquisar',
      'Buscar',
      'Cerca',
      'Suchen',
      'Rechercher',
    ]);
    expect(getI18nProvider('it').locales?.map(({ name }) => name)).toEqual([
      'English',
      'Português',
      'Español',
      'Italiano',
      'Deutsch',
      'Français',
    ]);
  });
});
