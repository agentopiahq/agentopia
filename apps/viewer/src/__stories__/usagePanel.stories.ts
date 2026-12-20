import { mockUsageReport } from '../mockUsage';
import { UsagePanel } from '../usagePanel';
import { STORY_USAGE_DAY } from './lib/harness';

/**
 * The usage ledger the usage board opens, over the made-up usage the
 * marketing site's office shows (`mockUsage.ts`), dated to a fixed day so
 * the story draws the same every time.
 */

export default {
  title: 'Office/Usage ledger',
  parameters: { layout: 'fullscreen' },
};

export const Ledger = {
  render: () => {
    const host = document.createElement('div');
    host.style.cssText = 'position:relative;width:100%;height:100vh;background:#e3dac6;';
    const panel = new UsagePanel(host, { onClose: () => panel.open() });
    panel.update(mockUsageReport(STORY_USAGE_DAY), { demo: true });
    panel.open();
    return host;
  },
};
