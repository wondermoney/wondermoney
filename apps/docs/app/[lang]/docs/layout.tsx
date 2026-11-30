import { notFound } from 'next/navigation';
import { source } from '@/lib/source';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { baseOptions } from '@/lib/layout.shared';
import { isLocale } from '@/lib/i18n';
import { AnalyticsSettings } from '@/components/analytics';

export default async function Layout({ children, params }: LayoutProps<'/[lang]/docs'>) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();

  return (
    <DocsLayout tree={source.getPageTree(lang)} {...baseOptions(lang)} sidebar={{ footer: <AnalyticsSettings locale={lang} /> }}>
      {children}
    </DocsLayout>
  );
}
