import { describe, expect, it } from 'vitest';

import { createCategoryRequestSchema, updateCategoryRequestSchema } from '../category';

const parseCreate = (body: unknown) => createCategoryRequestSchema.safeParse({ body });
const parseUpdate = (body: unknown) => updateCategoryRequestSchema.safeParse({ body, params: { categoryId: '7' } });

/*
 * Categories are shared across every member of a household and their colour is rendered in budgets,
 * charts and badges on web and mobile. Only a 6-digit hex colour (#rrggbb) is accepted on write.
 */
describe('category color validation', () => {
  it.each(['#f3f3f3', '#FED7AA', '#12aB34', '#000000'])('accepts valid #rrggbb hex %s on create and update, preserving case', (color) => {
    const created = parseCreate({ color, name: 'Groceries' });
    const updated = parseUpdate({ color });

    expect(created.success).toBe(true);
    expect(created.data?.body.color).toBe(color);
    expect(updated.success).toBe(true);
    expect(updated.data?.body.color).toBe(color);
  });

  it('allows omitting color on create and update', () => {
    expect(parseCreate({ name: 'Groceries' }).success).toBe(true);
    expect(parseUpdate({ name: 'Groceries' }).success).toBe(true);
  });

  it.each([
    ['style-breakout XSS payload', 'red;}</style><img src=x onerror=alert(1)>'],
    ['closing style tag only', '</style><svg onload=alert(1)>'],
    ['CSS injection payload', 'red; } body { background: url(https://attacker.example/x) }'],
    ['named CSS color', 'red'],
    ['3-digit hex', '#fff'],
    ['8-digit hex', '#11223344'],
    ['missing leading hash', 'f3f3f3'],
    ['non-hex characters', '#gggggg'],
    ['surrounding whitespace', ' #f3f3f3 '],
    ['empty string', ''],
    ['url() function', 'url(javascript:alert(1))'],
  ])('rejects %s on create and update', (_label, color) => {
    expect(parseCreate({ color, name: 'Groceries' }).success).toBe(false);
    expect(parseUpdate({ color }).success).toBe(false);
  });
});

describe('category parent', () => {
  it('reports an invalid parent as a field error', () => {
    const result = parseCreate({ name: 'Groceries', parentCategoryKey: 'not-a-category-id' });
    expect(result.error?.issues[0]?.path).toEqual(['body', 'parentCategoryKey']);
  });

  it('keeps accepting the string ID and the form’s empty parent', () => {
    expect(parseCreate({ name: 'Groceries', parentCategoryKey: '7' }).data?.body.parentCategoryKey).toBe(7);
    expect(parseCreate({ name: 'Groceries', parentCategoryKey: '' }).data?.body.parentCategoryKey).toBeUndefined();
  });
});
