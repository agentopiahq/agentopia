import { type MetadataRoute } from 'next';

import { docsPages } from '@/docs/source';
import { sitemapEntries } from '@/seo';

export default function sitemap(): MetadataRoute.Sitemap {
  return sitemapEntries(docsPages());
}
