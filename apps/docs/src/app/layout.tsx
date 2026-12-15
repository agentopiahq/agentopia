import { RootProvider } from 'fumadocs-ui/provider/next';
import type { Metadata } from 'next';

import './global.css';

export const metadata: Metadata = {
  title: { template: '%s · Agentopia docs', default: 'Agentopia docs' },
  description: 'How to install Agentopia, use the office, and how it works underneath.',
  icons: { icon: '/favicon.ico' },
};

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="flex min-h-screen flex-col">
        <RootProvider>{children}</RootProvider>
      </body>
    </html>
  );
}
