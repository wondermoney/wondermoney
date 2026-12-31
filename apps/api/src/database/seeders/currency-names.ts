import type { EntityManager } from '@mikro-orm/core';

/**
 * Names `CurrencySeeder` once stored with broken characters or a footnote mark: the code, the text
 * exactly as it was stored, and the name it has now. The broken text is meant to stay broken here.
 */
export const CURRENCY_NAME_CORRECTIONS: readonly (readonly [code: string, was: string, name: string])[] = [
  ['CNY', 'Chinese yuan[7]', 'Chinese yuan'],
  ['COU', 'Unidad de Valor Real (UVR) (funds code)[8]', 'Unidad de Valor Real (UVR) (funds code)'],
  ['ISK', 'Icelandic krÃ³na', 'Icelandic króna'],
  ['MNT', 'Mongolian tÃ¶grÃ¶g', 'Mongolian tögrög'],
  ['NIO', 'Nicaraguan cÃ³rdoba', 'Nicaraguan córdoba'],
  ['PHP', 'Philippine peso[12]', 'Philippine peso'],
  ['PLN', 'Polish zÅ,oty', 'Polish złoty'],
  ['PYG', 'Paraguayan guaranÃ', 'Paraguayan guaraní'],
  ['SVC', 'Salvadoran colÃ³n', 'Salvadoran colón'],
  ['TOP', 'Tongan paÊ»anga', 'Tongan paʻanga'],
  ['UYW', 'Unidad previsional[14]', 'Unidad previsional'],
  ['VND', 'Vietnamese Ä`á»“ng', 'Vietnamese đồng'],
];

/**
 * Corrects those names in a database seeded before they were, and answers how many it changed. One
 * statement, which matches a row by its code and its whole old name: a name that is right already,
 * or that somebody changed, is left alone, and a second run writes nothing.
 */
export async function correctCurrencyNames(em: EntityManager): Promise<number> {
  const result = await em.getConnection().execute<{ affectedRows?: number }>(
    `update currency set description = correction.name
       from (values ${CURRENCY_NAME_CORRECTIONS.map(() => '(?, ?, ?)').join(', ')}) as correction (code, was, name)
      where currency.code = correction.code and currency.description = correction.was`,
    CURRENCY_NAME_CORRECTIONS.flat(),
    'run',
  );
  return result.affectedRows ?? 0;
}
