import { FIXTURES, type FixtureName, readFixture } from '@/docs/fixtures';
import { playBus, summarize } from '@/docs/playback';

describe('playBus', () => {
  it.each(Object.keys(FIXTURES) as FixtureName[])('plays %s line by line', (name) => {
    const text = readFixture(name);
    const steps = playBus(text);
    expect(steps).toHaveLength(text.trim().split('\n').length);
    // The header first, which stages nothing.
    expect(steps[0].event).toBeNull();
    expect(steps.slice(1).some((step) => step.event)).toBe(true);
  });

  it('brings a helper in and walks it out', () => {
    const steps = playBus(readFixture('02-subagent'));
    const roles = steps.map((step) =>
      summarize(step.state)
        .workers.map((w) => w.role)
        .join()
    );
    expect(roles).toContain('lead,helper');
    expect(summarize(steps.at(-1)!.state).phase).toBe('closed');
  });

  it('holds the desk on your OK while the agent asks', () => {
    const steps = playBus(readFixture('05-approval-and-failure'));
    const asking = steps.find((step) => step.event?.kind === 'approval.request');
    expect(asking && summarize(asking.state).phase).toBe('awaiting_approval');
    expect(summarize(steps.at(-1)!.state).failures).toBe(1);
  });

  it('skips lines it cannot read', () => {
    expect(playBus('not json\n\n')).toEqual([]);
  });
});
