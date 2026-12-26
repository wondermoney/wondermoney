import { globSync, readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { expect, test } from 'vitest';

interface Page {
  slug: string;
  step: string;
  url: string;
  actions?: {
    type: string;
    text?: string;
    selector?: string;
    from?: string;
    locales?: { pt: string; es: string };
  }[];
}

// Route groups are invisible in a URL. The capture script supplies numeric IDs.
const webRoutes = new Set(
  globSync('../web/app/**/page.tsx').map((file) => file
    .replace('../web/app/', '')
    .replace(/\([^)]+\)\//g, '')
    .replace('[locale]', 'en')
    .replace(/\[([^\]]+)\]/g, '<$1>')
    .replace('/page.tsx', '')),
);
const configs = globSync('scripts/captures/*.yaml').map((file) =>
  load(readFileSync(file, 'utf8')) as { section: string; pages: Page[] },
);
const outputs = configs.flatMap(({ section, pages }) =>
  pages.map(({ slug, step }) => `${section}/${slug}-${step}.png`),
);

for (const { section, pages } of configs) {
  for (const { slug, step, url, actions = [] } of pages) {
    test(`${section}/${slug}/${step} has a current capture target and localized labels`, () => {
      const reuse = actions.find((action) => action.type === 'reuse');
      if (reuse) {
        expect(outputs).toContain(reuse.from);
        return;
      }

      if (url.startsWith('{web}/')) {
        expect(webRoutes.has(url.replace('{web}/', '').split('?')[0]), url).toBe(true);
      } else {
        const path = url.replace('{docs}/en/docs/', '');
        const anchor = actions.find((action) => action.type === 'wait-text');
        for (const locale of ['en', 'pt', 'es'] as const) {
          const source = readFileSync(`content/docs/${locale}/${path}/index.mdx`, 'utf8');
          const metadata = load(source.split('---')[1]) as { title: string };
          expect(locale === 'en' ? anchor?.text : anchor?.locales?.[locale]).toBe(metadata.title);
        }
      }

      for (const action of actions) {
        if (!['click-role', 'click-text', 'wait-text'].includes(action.type) && !action.selector?.includes('[aria-label=')) continue;
        expect(action.locales?.pt, JSON.stringify(action)).toBeTruthy();
        expect(action.locales?.es, JSON.stringify(action)).toBeTruthy();
      }
    });
  }
}
