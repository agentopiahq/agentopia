import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { ReactNode } from 'react';

import { baseOptions } from '@/docs/layout';
import { source } from '@/docs/source';

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <DocsLayout tree={source.getPageTree()} {...baseOptions()}>
      {children}
    </DocsLayout>
  );
}
