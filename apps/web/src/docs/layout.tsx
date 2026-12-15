import { ArrowTopRightOnSquareIcon } from '@heroicons/react/20/solid';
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
    links: [
      {
        // Opens in a new tab, its icon after the name (an empty `icon` keeps
        // Fumadocs from putting its own before it).
        text: (
          <span className="inline-flex items-center gap-1.5">
            Website
            <ArrowTopRightOnSquareIcon aria-hidden className="size-3.5 opacity-70" />
          </span>
        ),
        url: '/',
        external: true,
        icon: <></>,
      },
    ],
    githubUrl: GITHUB_URL,
  };
}
