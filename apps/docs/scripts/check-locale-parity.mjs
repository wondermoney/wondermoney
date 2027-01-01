/**
 * Keep the documentation locales in step.
 *
 * A page that exists only in English is invisible to a Portuguese or Spanish
 * reader, and Fumadocs builds each sidebar from that locale's `meta.json`, so an
 * entry added to one locale's navigation and not the others silently drops a
 * page from the other sidebars. Both failures ship with a green build because
 * nothing compares the locale trees.
 *
 * This compares them: every `.mdx` page and `meta.json` must exist in `en`,
 * `pt` and `es`, and every `meta.json` must list the same pages in the same
 * order. The failure names the locale, the file and the entry, so the fix is
 * adding the missing sibling rather than reading this script.
 *
 * Italian, German and French are partly translated, and a page they do not have yet shows
 * the English one with a notice, so nothing here asks for a missing one. A page that
 * does exist must keep up with the English one, section by section: the same
 * headings (each heading carries the English anchor, `## Titolo
 * [#english-anchor]`, so links work before and after a page is translated), the
 * same blocks, links, inline code, interface labels and numbers. Their `meta.json`
 * needs only its `title`; its pages follow the English navigation.
 * What this cannot see is a sentence reworded in English with none of those changed.
 *
 *   node scripts/check-locale-parity.mjs
 */
import { getTableOfContents } from 'fumadocs-core/content/toc';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, sep } from 'node:path';

const DEFAULT_CONTENT = join(dirname(fileURLToPath(import.meta.url)), '..', 'content/docs');

/** Locales that have every page. */
const COMPLETE_LOCALES = ['en', 'pt', 'es'];
/** Locales that ship page by page. */
const PARTIAL_LOCALES = ['it', 'de', 'fr'];
const DEFAULT_LOCALE = 'en';
/**
 * Marketing-site pages whose address is translated, as `locale path: English path`. A docs page
 * links to the page in its own language, and this says which English link that is.
 */
const TRANSLATED_PATHS = {
  '/pt/da-folha-de-calculo-para-uma-app': '/en/from-spreadsheet-to-app',
  '/es/de-la-hoja-de-calculo-a-una-app': '/en/from-spreadsheet-to-app',
  '/fr/du-tableur-a-une-application': '/en/from-spreadsheet-to-app',
  '/de/von-der-tabelle-zur-app': '/en/from-spreadsheet-to-app',
  '/it/dal-foglio-di-calcolo-a-un-app': '/en/from-spreadsheet-to-app',
  '/de/tools/aktien-etf-veraeusserungsgewinn-rechner-portugal': '/en/tools/portugal-shares-etf-capital-gains-calculator',
  '/fr/tools/calculateur-plus-values-actions-etf-portugal': '/en/tools/portugal-shares-etf-capital-gains-calculator',
  '/it/tools/calcolatore-plusvalenze-azioni-etf-portogallo': '/en/tools/portugal-shares-etf-capital-gains-calculator',
};

function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

/** `pages` entries may be a slug or a `[title](url)`-style object; compare both. */
const entryKey = (entry) => (typeof entry === 'string' ? entry : JSON.stringify(entry));

const matches = (text, pattern) => [...text.matchAll(pattern)].map((match) => match[1] ?? match[0]);

/**
 * What a translation keeps of each section of a page, by heading anchor: how many blocks of each
 * kind it has, and the links, inline code, bold labels and numbers in it.
 * @param {string} source
 * @param {string} locale
 */
export function pageOutline(source, locale) {
  const body = source.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '');
  const anchors = getTableOfContents(body).map((item) => `${'#'.repeat(item.depth)} ${item.url}`);
  /** @type {{ heading: string; text: string }[]} */
  const sections = [{ heading: 'the introduction', text: '' }];
  let fenced = false;
  for (const line of body.split('\n')) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    if (!fenced && /^#{1,6}\s/.test(line)) {
      sections.push({ heading: anchors[sections.length - 1] ?? line, text: '' });
    } else {
      sections.at(-1).text += `${line}\n`;
    }
  }
  return sections.map(({ heading, text }) => {
    const images = matches(text, /<DocsImage[\s\S]*?\/>/g).length;
    const prose = text.replace(/```[\s\S]*?```/g, '').replace(/<DocsImage[\s\S]*?\/>/g, '');
    const code = matches(prose, /`([^`\n]+)`/g);
    const noCode = prose.replace(/`[^`\n]+`/g, '');
    const links = matches(noCode, /\]\(([^)\s]+)\)/g).map((href) =>
      href
        .replace(/^(https:\/\/wonder\.money)(\/[^#?]*)/, (_, site, path) => site + (TRANSLATED_PATHS[path] ?? path))
        .replace(new RegExp(`^(https://(?:[a-z]+\\.)?wonder\\.money)?/${locale}(?=[/#?]|$)`), `$1/${DEFAULT_LOCALE}`),
    );
    const words = noCode.replace(/\]\([^)\s]+\)/g, ']').replace(/^\s*\d+\.\s/gm, '');
    return {
      heading,
      measures: {
        paragraphs: noCode.split(/\n\s*\n/).filter((block) => /\S/.test(block) && !/^\s*(?:[-*]\s|[|<]|\d+\.\s)/.test(block)).length,
        'list items': matches(noCode, /^\s*(?:[-*]|\d+\.)\s/gm).length,
        'table rows': matches(noCode, /^\s*\|/gm).length,
        images,
        components: matches(noCode, /<([A-Z]\w*)/g).sort(),
        links: links.sort(),
        'inline code': code.sort(),
        'bold labels': matches(words, /\*\*[^*]+\*\*/g).length,
        // French groups thousands with a no-break space: `5 000` is the English `5,000`. Its name for
        // the period "Year to Date" has a number the English one doesn't.
        numbers: matches(words.replace(/depuis le 1er janvier/gi, '').replace(/(?<=\d)[\u00a0\u202f](?=\d{3}(?!\d))/g, ''), /\d+(?:[.,]\d+)*/g).map((number) => number.replace(/[.,]/g, '')).sort(),
      },
    };
  });
}

/** What `actual` lacks or has too much of, in words; empty when the two are the same. */
function difference(expected, actual) {
  if (typeof expected === 'number') {
    return expected === actual ? '' : `${actual}, ${DEFAULT_LOCALE} has ${expected}`;
  }
  const rest = [...actual];
  const missing = expected.filter((item) => {
    const index = rest.indexOf(item);
    if (index === -1) return true;
    rest.splice(index, 1);
    return false;
  });
  return [
    missing.length > 0 ? `missing ${missing.join(', ')}` : '',
    rest.length > 0 ? `not in ${DEFAULT_LOCALE}: ${rest.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('; ');
}

/** Where a translated page no longer says what its English original says. */
export function outdatedSections(reference, translation, locale) {
  const expected = pageOutline(reference, DEFAULT_LOCALE);
  const actual = pageOutline(translation, locale);
  const headings = difference(
    expected.map((section) => section.heading),
    actual.map((section) => section.heading),
  );
  if (headings) return [`headings: ${headings}`];
  if (expected.some((section, index) => section.heading !== actual[index].heading)) {
    return [`headings: not in the order ${DEFAULT_LOCALE} has them`];
  }
  return expected.flatMap(({ heading, measures }, index) =>
    Object.entries(measures).flatMap(([name, value]) => {
      const found = difference(value, actual[index].measures[name]);
      return found ? [`${heading}, ${name}: ${found}`] : [];
    }),
  );
}

/**
 * Everything out of step under `content`, one message each.
 * @param {string} [content]
 */
export function checkLocaleParity(content = DEFAULT_CONTENT) {
  /** @type {string[]} */
  const failures = [];

  const filesByLocale = (locale) => {
    const directory = join(content, locale);
    return new Map(
      walk(directory).map((path) => [relative(directory, path).split(sep).join('/'), path]),
    );
  };

  const locales = [...COMPLETE_LOCALES, ...PARTIAL_LOCALES];
  const localeFiles = Object.fromEntries(locales.map((locale) => [locale, filesByLocale(locale)]));
  const referenceFiles = localeFiles[DEFAULT_LOCALE];

  for (const locale of locales) {
    if (locale === DEFAULT_LOCALE) continue;

    const files = localeFiles[locale];

    if (!PARTIAL_LOCALES.includes(locale)) {
      for (const file of referenceFiles.keys()) {
        if (!files.has(file)) {
          failures.push(
            `${locale}: "${file}" exists in ${DEFAULT_LOCALE} but not in ${locale}. ` +
              `Add apps/docs/content/docs/${locale}/${file}.`,
          );
        }
      }
    }

    for (const [file, path] of files) {
      const referencePath = referenceFiles.get(file);
      if (!referencePath) {
        failures.push(
          `${locale}: "${file}" has no ${DEFAULT_LOCALE} counterpart. ` +
            `Add apps/docs/content/docs/${DEFAULT_LOCALE}/${file} or remove the ${locale} file.`,
        );
      } else if (PARTIAL_LOCALES.includes(locale) && file.endsWith('.mdx')) {
        const outdated = outdatedSections(readFileSync(referencePath, 'utf8'), readFileSync(path, 'utf8'), locale);
        for (const change of outdated) {
          failures.push(
            `${locale}/${file} is behind ${DEFAULT_LOCALE}/${file} (${change}). ` +
              `Bring the ${locale} page up to date, or delete it to show the ${DEFAULT_LOCALE} one until it is.`,
          );
        }
      }
    }
  }

  for (const [file, referencePath] of referenceFiles) {
    if (!file.endsWith('meta.json')) continue;

    const reference = JSON.parse(readFileSync(referencePath, 'utf8'));
    if (!Array.isArray(reference.pages)) {
      failures.push(`${DEFAULT_LOCALE}/${file}: "pages" is missing or is not an array.`);
      continue;
    }

    const expected = reference.pages.map(entryKey);

    for (const locale of locales) {
      if (locale === DEFAULT_LOCALE) continue;

      const path = localeFiles[locale].get(file);
      if (!path) continue; // Reported above as a missing file, unless the locale is partial.

      const meta = JSON.parse(readFileSync(path, 'utf8'));
      // Without "pages", a partial locale's section follows the default navigation (lib/partial-locale.ts).
      if (PARTIAL_LOCALES.includes(locale) && meta.pages === undefined) continue;
      if (!Array.isArray(meta.pages)) {
        failures.push(`${locale}/${file}: "pages" is missing or is not an array.`);
        continue;
      }

      const actual = meta.pages.map(entryKey);

      for (const entry of expected) {
        if (!actual.includes(entry)) {
          failures.push(
            `${locale}/${file}: "pages" is missing "${entry}", which ${DEFAULT_LOCALE}/${file} lists. ` +
              'Add the same entry to the other locales.',
          );
        }
      }
      for (const entry of actual) {
        if (!expected.includes(entry)) {
          failures.push(
            `${locale}/${file}: "pages" lists "${entry}", which ${DEFAULT_LOCALE}/${file} does not. ` +
              `Add it to ${DEFAULT_LOCALE}/${file} or remove it from ${locale}.`,
          );
        }
      }

      const sameOrder =
        expected.length === actual.length &&
        expected.every((entry, index) => entry === actual[index]);
      const sameEntries =
        expected.every((entry) => actual.includes(entry)) &&
        actual.every((entry) => expected.includes(entry));

      if (!sameOrder && sameEntries) {
        failures.push(
          `${locale}/${file}: "pages" order differs from ${DEFAULT_LOCALE}/${file}. ` +
            'Keep the navigation order the same in every locale.',
        );
      }
    }
  }

  const count = (locale, extension) => [...localeFiles[locale].keys()].filter((file) => file.endsWith(extension)).length;
  const pages = count(DEFAULT_LOCALE, '.mdx');
  const partial = PARTIAL_LOCALES.map((locale) => `${locale} has ${count(locale, '.mdx')} of ${pages} pages, all up to date`);
  const summary =
    `Locale parity check passed — ${pages} pages and ${count(DEFAULT_LOCALE, 'meta.json')} navigation files ` +
    `in ${COMPLETE_LOCALES.join(', ')}; ${partial.join('; ')}.`;

  return { failures, summary };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { failures, summary } = checkLocaleParity();
  if (failures.length > 0) {
    console.error(`Locale parity check failed (${failures.length}):\n`);
    for (const failure of failures) console.error(`  • ${failure}\n`);
    process.exit(1);
  }
  console.log(summary);
}
