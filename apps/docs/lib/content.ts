import { defineDocs } from 'fumadocs-mdx/macro';
import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';

// The bundler replaces this call with imports of the content files, so `dir`, `files` and `async`
// must be literals. See https://fumadocs.dev/docs/mdx/collections
export const docs = defineDocs({
  dir: 'content/docs',
  docs: {
    schema: pageSchema,
    // `AGENTS.md` is a contributor guide, not docs content; the default
    // `**/*.{md,mdx}` glob would otherwise treat it as a docs page.
    files: ['**/*.{md,mdx}', '!**/AGENTS.md'],
    async: false,
  },
  meta: {
    schema: metaSchema,
  },
});
