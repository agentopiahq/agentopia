import { LimitsReport } from '@agentopia/core';

import { LimitsPanel } from '../limitsPanel';
import { mockLimitsReport } from '../mockLimits';
import { STORY_USAGE_DAY } from './lib/harness';

/**
 * The plan usage the projection screen opens: a tab per agent, the current
 * windows, and the past year by week or month. Over the made-up year the
 * marketing site's office shows (`mockLimits.ts`), dated to a fixed day so
 * the story draws the same every time. The screen itself is in Office/Objects.
 */

export default {
  title: 'Office/Plan usage',
  parameters: { layout: 'fullscreen' },
};

const REPORT = mockLimitsReport(STORY_USAGE_DAY);

/** The report as a real office has it: not a demo, so refresh works. */
const live = (report: LimitsReport): LimitsReport => ({ ...report, demo: false });

/** One harness changed, the others as they are. */
const withHarness = (
  report: LimitsReport,
  harness: string,
  change: Partial<LimitsReport['harnesses'][number]>
): LimitsReport => ({
  ...report,
  harnesses: report.harnesses.map((h) => (h.harness === harness ? { ...h, ...change } : h)),
});

function panel(
  report: LimitsReport | 'reading' | 'none',
  tab: string | null = 'claude',
  months = false
): HTMLElement {
  const host = document.createElement('div');
  host.style.cssText = 'position:relative;width:100%;height:100vh;background:#e3dac6;';
  const limits = new LimitsPanel(host, {
    onTab: () => undefined,
    onRefresh: async () => undefined,
  });
  limits.update(report);
  // Opened once the host is on the page, so the chart is sized to it.
  requestAnimationFrame(() => {
    limits.open(tab);
    if (months) {
      host.querySelector<HTMLButtonElement>('button[aria-label="By months"]')?.click();
    }
  });
  return host;
}

/** Claude Code on a Max plan: the week for every model, Fable's own week, and a year of weeks. */
export const ClaudeCode = { name: 'Claude Code', render: () => panel(REPORT) };

/** Codex on Plus: a five-hour session as well as the week, which starts on its own day. */
export const Codex = { render: () => panel(REPORT, 'codex') };

/** The past year by month: each month's average, with a line at its highest. */
export const ByMonths = { name: 'By months', render: () => panel(REPORT, 'claude', true) };

/** Before the first report: the boards' tally, counting. */
export const Reading = { render: () => panel('reading', null) };

/** Read again: the last figures stay up under a strip that counts. */
export const Refreshing = {
  render: () => panel(withHarness(live(REPORT), 'claude', { reading: true })),
};

/** An agent with no plan usage to give: not installed here, or not signed in to a plan. */
export const Unavailable = {
  render: () =>
    panel(withHarness(live(REPORT), 'codex', { history: null, reading: false }), 'codex'),
};
