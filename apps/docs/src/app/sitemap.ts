import type { MetadataRoute } from 'next';

import { absoluteDocsUrl } from '@/lib/shared';
import { source } from '@/lib/source';

/** Every docs page, at `/docs/sitemap.xml`; the website's robots.txt names it. */
export default function sitemap(): MetadataRoute.Sitemap {
  return source.getPages().map((page) => ({ url: absoluteDocsUrl(page.url) }));
}
