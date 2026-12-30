import { describe, expect, it } from 'vitest';

import { isInternalAccountEmail, isInternalEmailList } from '@config/internal-account';

describe('internal accounts', () => {
  it.each([
    'test-0b8f7c1e-6f0e-4d0e-9a58-2f1f6f2f9a11@wonder.money',
    'TEST-0B8F7C1E-6F0E-4D0E-9A58-2F1F6F2F9A11@Wonder.Money',
    'test+0b8f7c1e-6f0e-4d0e-9a58-2f1f6f2f9a11@example.invalid',
    'test+signup-1@example.com',
    ' Test+Signup@Example.com ',
  ])('takes %s as a test account', (email) => {
    expect(isInternalAccountEmail(email, {})).toBe(true);
  });

  it.each([
    'test@example.com',
    'test-0b8f7c1e-6f0e-4d0e-9a58-2f1f6f2f9a11@example.com',
    'test-0b8f7c1e-6f0e-4d0e-9a58-2f1f6f2f9a11@wonder.money.example.com',
    'test-ana@wonder.money',
    'test+@example.com',
    'test+-a@example.com',
    'contest+a@example.com',
    'tester+a@example.com',
    'my.test+a@example.com',
    'ana+test@example.com',
    'ana@test.example.com',
    'test+a',
    '',
  ])('does not take %s as one', (email) => {
    expect(isInternalAccountEmail(email, {})).toBe(false);
  });

  const env = { ANALYTICS_INTERNAL_EMAILS: ' Ana@example.com, @team.example ,' };

  it.each([
    ['a listed address', 'ana@example.com', true],
    ['a listed address in other case', 'ANA@Example.com', true],
    ['a tagged form of a listed address', 'ana+store@example.com', true],
    ['anyone at a listed domain', 'rui@team.example', true],
    ['another address at the same provider', 'joana@example.com', false],
    ['an address that only ends like a listed one', 'mariana@example.com', false],
    ['a subdomain of a listed domain', 'rui@mail.team.example', false],
    ['a domain that only ends like a listed one', 'rui@otherteam.example', false],
  ])('%s', (_case, email, internal) => {
    expect(isInternalAccountEmail(email, env)).toBe(internal);
  });

  it('refuses a list entry that would match nobody', () => {
    expect(isInternalEmailList('ana@example.com,@team.example')).toBe(true);
    expect(isInternalEmailList('')).toBe(true);
    expect(isInternalEmailList('team.example')).toBe(false);
    expect(isInternalEmailList('ana@example.com rui@example.com')).toBe(false);
    expect(isInternalEmailList('@')).toBe(false);
  });
});
