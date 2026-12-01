import type { MetadataRoute } from 'next';
import { AI_CRAWLERS } from '@/lib/aiCrawlers';
import { absoluteUrl } from '@/lib/metadata';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: '*', allow: '/' },
      // Named so a broad block elsewhere never catches them; the roster and why is in lib/aiCrawlers.ts.
      { userAgent: [...AI_CRAWLERS], allow: '/' },
    ],
    sitemap: absoluteUrl('/sitemap.xml'),
  };
}
