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
  const frame = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);

  // On a page that scrolls, a plain wheel turn scrolls the page rather than
  // zooming the office: only a pinch (a wheel with Ctrl) reaches the office.
  useEffect(() => {
    const el = frame.current;
    if (!el) {
      return;
    }
    const scrollPage = (e: WheelEvent) => {
      if (!e.ctrlKey) {
        e.stopPropagation();
      }
    };
    el.addEventListener('wheel', scrollPage, { capture: true });
    return () => el.removeEventListener('wheel', scrollPage, { capture: true });
  }, []);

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
      <div ref={frame}>
        <div
          ref={host}
          role="region"
          aria-label="The Agentopia office, playing demo sessions"
          className="relative w-full overflow-hidden rounded-xl border bg-[#e3dac6]"
          style={{ height }}
        />
      </div>
      <figcaption className="mt-2 text-center text-sm text-fd-muted-foreground">
        A live demo with made-up sessions. Drag to look around, pinch or Ctrl-scroll to zoom, and
        click things.
      </figcaption>
    </figure>
  );
}
