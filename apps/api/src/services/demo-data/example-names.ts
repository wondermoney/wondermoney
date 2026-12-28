/**
 * The example household (`/v1/example`) is the demo's, read by someone looking for their own bank
 * in it, so no real one may be named. The public demo keeps the names it was seeded with: these
 * are swapped on the way out. `example-household.http.test.ts` compares every answer with the
 * list of real institutions, so a bank added to the demo seed fails there until it is named here.
 */
const INVENTED_NAMES: readonly (readonly [pattern: RegExp, invented: string])[] = [
  [/(?:Banco )?ActivoBank/gi, 'Example Bank'],
  [/Revolut/gi, 'Sample Bank'],
  [/Banco Atl[aâ]ntico/gi, 'Example Home Loans'],
  [/PayPal /gi, ''],
];

const BANK_FIELD = 'accountFinancialInstitutionKey';

/** `body` as JSON carries it, with every real bank's name invented and its logo left out. */
export function withInventedNames(body: unknown): unknown {
  // `stringify` first calls each entity's own `toJSON`, so what is rewritten is what would be sent.
  const json = JSON.stringify(body ?? null, (key, value: unknown) => {
    if (key === BANK_FIELD && value !== null && typeof value === 'object') return { ...value, logoUrl: null };
    return typeof value === 'string' ? inventNames(value) : value;
  });
  return JSON.parse(json);
}

function inventNames(text: string): string {
  return INVENTED_NAMES.reduce((renamed, [pattern, invented]) => renamed.replace(pattern, invented), text);
}
