import defaultMdxComponents from 'fumadocs-ui/mdx';
import { DocsImage } from '@/components/docs-image';
import ApiReferencePage from '@/components/ApiReference';
import type { MDXComponents } from 'mdx/types';
import type { ComponentProps, ComponentType } from 'react';
import { localizeDocsHref } from '@/lib/partial-locale';

export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultMdxComponents,
    DocsImage,
    ApiReferencePage,
    ...components,
  } satisfies MDXComponents;
}

/**
 * Keeps the reader of a stand-in page in their own language: its links to the docs in `from` go to
 * the same pages in `to`.
 */
export function withLocaleLinks(Link: ComponentType<ComponentProps<'a'>>, from: string, to: string) {
  return function LocaleLink({ href, ...props }: ComponentProps<'a'>) {
    return <Link href={href && localizeDocsHref(href, from, to)} {...props} />;
  };
}

declare global {
  type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
