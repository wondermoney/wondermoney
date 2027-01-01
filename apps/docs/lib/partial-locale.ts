// A locale can ship before all of its pages are translated (Italian, German and French do). Fumadocs shows the
// default locale's page where one is missing; these two keep its navigation in step.
//
// A file's path starts with its locale: `it/budgets/meta.json`, `it/start-here/index.mdx`.

type SourceFile = { type: 'page' | 'meta'; path: string; data: object };

/**
 * A section's `meta.json` that only gives a `title` lists the default locale's pages, in the same
 * order. So a partly translated locale names its sections, and a page added to the others shows up
 * in its navigation without a change here.
 */
export function withDefaultNavigation<File extends SourceFile>(files: File[], defaultLocale: string): File[] {
  const pagesOf = (file: File | undefined) => (file?.data as { pages?: string[] } | undefined)?.pages;
  const metas = new Map(files.filter((file) => file.type === 'meta').map((file) => [file.path, file]));
  return files.map((file) => {
    if (file.type !== 'meta' || pagesOf(file)) return file;
    const pages = pagesOf(metas.get(file.path.replace(/^[^/]+/, defaultLocale)));
    return pages ? { ...file, data: { ...file.data, pages } } : file;
  });
}

/** Without the `meta.json` files of sections that have no page in their locale. */
export function withoutEmptySections<File extends SourceFile>(files: File[]): File[] {
  const pages = files.filter((file) => file.type === 'page');
  return files.filter((file) => {
    if (file.type !== 'meta') return true;
    const section = file.path.slice(0, file.path.lastIndexOf('/') + 1);
    return pages.some((page) => page.path.startsWith(section));
  });
}

/** `/en/docs/budgets#x` as `/it/docs/budgets#x`; any other href is unchanged. */
export function localizeDocsHref(href: string, from: string, to: string): string {
  return href.replace(new RegExp(`^/${from}(?=/docs(?:[/?#]|$))`), `/${to}`);
}
