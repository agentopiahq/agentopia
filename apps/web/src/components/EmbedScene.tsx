'use client';

import { useEffect, useRef } from 'react';

import { FULL_WEBSITE_URL } from '@/constants';

/**
 * The office alone, for other sites to frame (`/embed`). The same demo as the
 * home page, but its link under the slogan opens the website in a new tab
 * rather than the get started card, since the card would be cramped in a
 * frame.
 */
export default function EmbedScene() {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let dispose: (() => void) | null = null;
    let cancelled = false;
    void import('@agentopia/viewer/hero').then(({ mountHero }) => {
      if (!cancelled && host.current) {
        dispose = mountHero(host.current, {
          link: { label: 'Get started', href: `${FULL_WEBSITE_URL}/#get-started` },
        });
      }
    });
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, []);

  return (
    <div
      ref={host}
      role="region"
      aria-label="The agentopia office, playing a demo session"
      className="relative h-svh w-full overflow-hidden bg-[#e3dac6]"
    />
  );
}
