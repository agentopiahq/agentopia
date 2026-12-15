import { FIXTURES, type FixtureName, readFixture } from '@/docs/fixtures';

import BusPlaygroundClient from './BusPlaygroundClient';

interface BusPlaygroundProps {
  /** Which recordings to offer, first shown first; all of them when left out. */
  fixtures?: FixtureName[];
}

/**
 * Steps through a real recorded bus file with core's own adapter and
 * reducer. The recordings are read at build time; the playing happens in the
 * browser.
 */
export default function BusPlayground({ fixtures }: BusPlaygroundProps) {
  const names = fixtures ?? (Object.keys(FIXTURES) as FixtureName[]);
  return (
    <BusPlaygroundClient
      recordings={names.map((name) => ({ name, label: FIXTURES[name], text: readFixture(name) }))}
    />
  );
}
