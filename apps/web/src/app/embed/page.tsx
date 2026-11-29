import { type Metadata } from 'next';

import EmbedScene from '@/components/EmbedScene';
import { TITLE } from '@/constants';

/**
 * The office alone, for other sites to show in an iframe. It is the only page
 * that may be framed (see `next.config.js`), and it stays out of search: the
 * home page is the office's canonical home.
 */
export const metadata: Metadata = {
  title: { absolute: TITLE },
  alternates: { canonical: '/' },
  robots: { index: false, follow: true },
};

export default function Embed() {
  return (
    <main>
      <EmbedScene />
    </main>
  );
}
