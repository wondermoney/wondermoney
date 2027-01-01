import { canonicalUrl, contentLocale, getPageImage, getPageMarkdownUrl, pageLocales, source } from '@/lib/source';
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  ViewOptionsPopover,
} from 'fumadocs-ui/layouts/docs/page';
import { notFound } from 'next/navigation';
import { getMDXComponents, withLocaleLinks } from '@/components/mdx';
import type { Metadata } from 'next';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import { gitConfig } from '@/lib/shared';
import { isLocale } from '@/lib/i18n';
import { docsLanguageAlternates } from '@/lib/metadata';
import { breadcrumbJsonLd, docsBreadcrumbItems, docsPageJsonLd } from '@/lib/schema';
import { JsonLd } from '@/components/json-ld';
import { TranslationNote } from '@/components/translation-note';
import { UntranslatedNotice } from '@/components/untranslated-notice';

export default async function Page(props: PageProps<'/[lang]/docs/[[...slug]]'>) {
  const params = await props.params;
  if (!isLocale(params.lang)) notFound();

  const page = source.getPage(params.slug, params.lang);
  if (!page) notFound();

  const MDX = page.data.body;
  const markdownUrl = getPageMarkdownUrl(page).url;
  // Another language's page stands in for one this language does not have yet.
  const textLocale = contentLocale(page);
  const isStandIn = textLocale !== params.lang;
  const pageUrl = canonicalUrl(page);
  const breadcrumbItems = docsBreadcrumbItems(textLocale, page.slugs, page.data.title);
  const RelativeLink = createRelativeLink(source, page);

  return (
    <>
      <JsonLd data={docsPageJsonLd({ locale: textLocale, title: page.data.title, description: page.data.description, url: pageUrl })} />
      <JsonLd data={breadcrumbJsonLd(breadcrumbItems)} />
      <DocsPage toc={page.data.toc} full={page.data.full}>
        {isStandIn ? <UntranslatedNotice locale={params.lang} /> : null}
        <DocsTitle lang={textLocale}>{page.data.title}</DocsTitle>
        <DocsDescription lang={textLocale} className="mb-0">{page.data.description}</DocsDescription>
        <div className="flex flex-row items-center gap-2 border-b pb-6">
          <MarkdownCopyButton markdownUrl={markdownUrl} />
          <ViewOptionsPopover
            markdownUrl={markdownUrl}
            githubUrl={`https://github.com/${gitConfig.user}/${gitConfig.repo}/blob/${gitConfig.branch}/content/docs/${page.path}`}
          />
        </div>
        <DocsBody lang={textLocale}>
          <MDX
            components={getMDXComponents({
              a: isStandIn ? withLocaleLinks(RelativeLink, textLocale, params.lang) : RelativeLink,
            })}
          />
        </DocsBody>
        <TranslationNote locale={textLocale} />
      </DocsPage>
    </>
  );
}

export async function generateStaticParams() {
  return source.generateParams('slug', 'lang');
}

export async function generateMetadata(
  props: PageProps<'/[lang]/docs/[[...slug]]'>,
): Promise<Metadata> {
  const params = await props.params;
  if (!isLocale(params.lang)) notFound();

  const page = source.getPage(params.slug, params.lang);
  if (!page) notFound();

  return {
    title: page.data.title,
    description: page.data.description,
    alternates: {
      canonical: canonicalUrl(page),
      languages: docsLanguageAlternates(page.slugs, pageLocales(page.slugs)),
    },
    openGraph: {
      title: page.data.title,
      description: page.data.description,
      url: canonicalUrl(page),
      images: getPageImage(page).url,
    },
  };
}
