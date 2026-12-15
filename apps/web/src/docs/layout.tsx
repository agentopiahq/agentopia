import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';

import { GITHUB_URL, TITLE } from '@/constants';

/** The docs' header: the site's icon and name, and links home and to GitHub. */
export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: (
        <>
          <img src="/favicon-32x32.png" alt="" width={22} height={22} />
          <span className="font-semibold">{TITLE}</span>
        </>
      ),
    },
    links: [{ text: 'Website', url: '/' }],
    githubUrl: GITHUB_URL,
  };
}
