import { type Metadata } from 'next';

import MarkdownPage from '@/app/(site)/(pages)/MarkdownPage';
import { pageMetadata } from '@/seo';

export const metadata: Metadata = pageMetadata('/privacy');

export default function Page() {
  return <MarkdownPage route="/privacy" />;
}
