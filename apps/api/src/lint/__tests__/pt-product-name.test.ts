import { Linter } from 'eslint';
import { describe, expect, it } from 'vitest';

import { PT_PRODUCT_NAME_SYNTAX } from '../pt-product-name';

const NAME = 'WonderMoney';

function problems(code: string): number {
  const messages = new Linter().verify(code, { rules: { 'no-restricted-syntax': ['error', PT_PRODUCT_NAME_SYNTAX] } });
  expect(messages.filter((message) => message.fatal)).toEqual([]);
  return messages.length;
}

describe('the product name in Portuguese text', () => {
  it.each([
    `const text = 'Abre as contas na ${NAME}';`,
    `const text = 'Pagamentos da ${NAME}';`,
    `const text = \`Olá\\nBem-vindo à ${NAME}.\`;`,
    `const copy = { en: 'A ${NAME} export', pt: 'A ${NAME} avisa-te' };`,
    'const copy = { pt: (brand) => `A tua conta da ${brand}` };',
    `const copy = { [SupportedLanguages.PT]: { body: 'Abre a ${NAME}' } };`,
    `const copy = { 'pt-PT': 'Abre a ${NAME}' };`,
  ])('refuses the feminine in %s', (code) => {
    expect(problems(code)).toBe(1);
  });

  it.each([
    `const copy = { it: 'Pagamenti da ${NAME}', pt: 'O ${NAME} avisa-te na tua conta ${NAME} ou na app ${NAME}' };`,
    'const copy = { en: (brand) => `Open a ${brand} account`, it: { from: (brand) => `da ${brand}` } };',
    `const text = 'Not a ${NAME} export';`,
  ])('accepts %s', (code) => {
    expect(problems(code)).toBe(0);
  });
});
