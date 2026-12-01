import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import robots from '@/app/robots';
import { AI_CRAWLERS } from './aiCrawlers';

describe('robots', () => {
  const { rules } = robots();
  const groups = Array.isArray(rules) ? rules : [rules];

  it('keeps every page open', () => {
    expect(groups).toContainEqual({ userAgent: '*', allow: '/' });
    expect(groups.some((group) => group.disallow)).toBe(false);
  });

  it.each(AI_CRAWLERS)('allows %s by name', (agent) => {
    const group = groups.find((rule) => [rule.userAgent].flat().includes(agent));
    expect(group?.allow).toBe('/');
    expect(group?.disallow).toBeUndefined();
  });

  it('names the same crawlers as the marketing site', () => {
    const landing = readFileSync(new URL('../../landing/public/robots.txt', import.meta.url), 'utf8');
    const named = [...landing.matchAll(/^User-agent: (.+)$/gmu)].map((match) => match[1]).filter((agent) => agent !== '*');
    expect([...named].sort()).toEqual([...AI_CRAWLERS].sort());
  });
});
