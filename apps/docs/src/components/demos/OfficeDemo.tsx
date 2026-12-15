'use client';

import { useEffect, useRef } from 'react';

interface OfficeDemoProps {
  /** How tall the office stands on the page, in CSS pixels. */
  height?: number;
  /** Plays one office exactly; left out, each visit plays a different one. */
  seed?: number;
}

/**
 * The real office, playing made-up sessions: the same renderer and director
 * as the app, fed by the website's endless demo script instead of your hooks.
 * It draws to a canvas and reads the window, so it loads only in the browser.
 */
export default function OfficeDemo({ height = 460, seed }: OfficeDemoProps) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let dispose: (() => void) | null = null;
    let cancelled = false;
    void import('@agentopia/viewer/hero').then(({ mountHero }) => {
      if (!cancelled && host.current) {
        dispose = mountHero(host.current, { embed: true, seed });
      }
    });
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [seed]);

  return (
    <figure className="not-prose my-6">
      <div
        ref={host}
        role="region"
        aria-label="The Agentopia office, playing demo sessions"
        className="relative w-full overflow-hidden rounded-xl border bg-[#e3dac6]"
        style={{ height }}
      />
      <figcaption className="mt-2 text-center text-sm text-fd-muted-foreground">
        A live demo with made-up sessions. Drag to look around, scroll to zoom, and click things.
      </figcaption>
    </figure>
  );
}
