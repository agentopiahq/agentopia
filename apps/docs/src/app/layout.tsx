import { RootProvider } from 'fumadocs-ui/provider/next';
import type { Metadata } from 'next';

import { BASE_PATH, SITE_URL } from '@/lib/shared';

import './global.css';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { template: '%s | Agentopia Docs', default: 'Agentopia Docs' },
  description: 'How to install Agentopia, use the office, and how it works underneath.',
};

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="flex min-h-screen flex-col">
        <RootProvider search={{ options: { api: `${BASE_PATH}/api/search` } }}>
          {children}
        </RootProvider>
      </body>
    </html>
  );
}
