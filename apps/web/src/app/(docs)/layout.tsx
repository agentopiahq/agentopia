import { Analytics } from '@vercel/analytics/next';
import { RootProvider } from 'fumadocs-ui/provider/next';
import { type Metadata, type Viewport } from 'next';
import { ReactNode } from 'react';

import { FULL_WEBSITE_URL, MAIN_COLOR, TITLE } from '@/constants';
import { SITE_ICONS } from '@/seo';

import './docs.css';

/**
 * The docs' root layout. The site's own root layout is `app/(site)/layout.tsx`:
 * the two share nothing but metadata, so Fumadocs' styles and theme never
 * reach the site's pages (and moving between them loads the page in full).
 */
export const metadata: Metadata = {
  metadataBase: new URL(FULL_WEBSITE_URL),
  title: { template: `%s | ${TITLE} Docs`, default: `${TITLE} Docs` },
  description: 'How to install Agentopia, use the office, and how it works underneath.',
  applicationName: TITLE,
  icons: SITE_ICONS,
  manifest: '/site.webmanifest',
};

export const viewport: Viewport = {
  themeColor: MAIN_COLOR,
};

export default function DocsRootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="flex min-h-screen flex-col">
        {/* No `d` key to switch the theme: it is easy to hit by accident. */}
        <RootProvider theme={{ hotKey: false }}>{children}</RootProvider>
        <Analytics />
      </body>
    </html>
  );
}
