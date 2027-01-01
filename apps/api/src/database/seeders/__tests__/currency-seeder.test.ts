import { describe, expect, it } from 'vitest';

import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Currency } from '@entity/Currency';

import { correctCurrencyNames, CURRENCY_NAME_CORRECTIONS } from '../currency-names';
import { CurrencySeeder } from '../CurrencySeeder';

/*
 * The names of the currencies are reference data that every client shows. Some were once stored with
 * broken characters or the footnote marks of the page they came from; a database that has those
 * gets the right names on the next start.
 */
describe('the names of the currencies', () => {
  const db = useTestDatabase();

  const seed = async () => {
    const em = db.em();
    await new CurrencySeeder().run(em, {});
    await em.flush();
  };
  const nameOf = async (code: string) => (await db.em().findOne(Currency, { code }))?.description;
  const rename = (code: string, description: string) => db.em().nativeUpdate(Currency, { code }, { description });

  it('are written with their own letters and no footnote marks', async () => {
    await seed();
    const names = (await db.em().find(Currency, {})).map((currency) => currency.description ?? '');

    expect(names.length).toBeGreaterThan(150);
    // Text read in the wrong encoding has stray signs, or an accented capital inside a word.
    expect(names.filter((name) => /[^\p{L}\d ().,/-]|(?<=\p{L})(?![A-Z])\p{Lu}/u.test(name))).toEqual([]);
    expect(await nameOf('PLN')).toBe('Polish złoty');
    expect(await nameOf('CNY')).toBe('Chinese yuan');
  });

  it('are corrected in a database seeded with the broken ones, once', async () => {
    await seed();
    const names = async () => (await db.em().find(Currency, {}, { orderBy: { code: 'asc' } })).map((currency) => `${currency.code} ${currency.description}`);
    const seeded = await names();
    for (const [code, was] of CURRENCY_NAME_CORRECTIONS) await rename(code, was);
    expect(await nameOf('ISK')).toBe('Icelandic krÃ³na');

    expect(await correctCurrencyNames(db.em())).toBe(CURRENCY_NAME_CORRECTIONS.length);
    expect(await names()).toEqual(seeded);
    expect(await correctCurrencyNames(db.em())).toBe(0);
  });

  it('stay as somebody changed them, and a missing currency stays missing', async () => {
    await seed();
    await rename('PLN', 'Zloty');
    await rename('CNY', 'Renminbi[7]');
    // The broken text of one currency on another is not the text that was seeded there.
    await rename('EUR', 'Chinese yuan[7]');
    await db.em().nativeDelete(Currency, { code: 'ISK' });

    expect(await correctCurrencyNames(db.em())).toBe(0);
    expect([await nameOf('PLN'), await nameOf('CNY'), await nameOf('EUR'), await nameOf('ISK')]).toEqual(['Zloty', 'Renminbi[7]', 'Chinese yuan[7]', undefined]);
  });
});
