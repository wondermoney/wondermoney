import { getPageImage, translatedSource } from '@/lib/source';
import { isLocale } from '@/lib/i18n';
import { notFound } from 'next/navigation';
import { ImageResponse } from 'next/og';
import { generate as DefaultImage } from 'fumadocs-ui/og';
import { appName } from '@/lib/shared';

export const revalidate = false;

export async function GET(_req: Request, { params }: RouteContext<'/og/docs/[lang]/[...slug]'>) {
  const { lang, slug } = await params;
  if (!isLocale(lang)) notFound();

  const page = translatedSource.getPage(slug.slice(0, -1), lang);
  if (!page) notFound();

  return new ImageResponse(
    <DefaultImage title={page.data.title} description={page.data.description} site={appName} />,
    {
      width: 1200,
      height: 630,
    },
  );
}

export function generateStaticParams() {
  return translatedSource.getPages().map((page) => ({
    lang: page.locale,
    slug: getPageImage(page).segments.slice(1),
  }));
}
