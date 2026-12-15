import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';

import { BASE_PATH, SITE_URL, appName, gitConfig } from './shared';

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: (
        <>
          <img src={`${BASE_PATH}/logo.svg`} alt="" width={22} height={22} />
          <span className="font-semibold">{appName}</span>
        </>
      ),
    },
    links: [{ text: 'Website', url: SITE_URL, external: true }],
    githubUrl: `https://github.com/${gitConfig.user}/${gitConfig.repo}`,
  };
}
