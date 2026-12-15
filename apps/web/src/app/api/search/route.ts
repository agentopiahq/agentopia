import { createFromSource } from 'fumadocs-core/search/server';

import { source } from '@/docs/source';

/** The docs' search, for the search box in their header. */
export const { GET } = createFromSource(source);
