import { SessionBoardReport, emptySessionBoard } from '@agentopia/core';

import { BoardContent, DEFAULT_BOARD, sampleSessionBoard, wipeBoard } from '../board';
import { BoardEditor } from '../boardEditor';

/**
 * The session board up close, as a click on the whiteboard opens it: every
 * session on a sticky note in its stage, the chart of sessions started a day,
 * and the tray. Over the authored board (`sampleSessionBoard`), dated to a
 * fixed moment so the story draws the same every time. Edits and marker stay
 * in the story; closing it opens it again.
 */

const NOW = Date.parse('2026-11-14T17:00:00Z');

export default {
  title: 'Office/Session board',
  parameters: { layout: 'fullscreen' },
};

function board(content: BoardContent, sessions: SessionBoardReport): HTMLElement {
  const host = document.createElement('div');
  host.style.cssText = 'position:relative;width:100%;height:100vh;background:#e3dac6;';
  let kept = content;
  const editor = new BoardEditor(host, {
    onChange: (next) => {
      kept = next;
    },
    onClose: () => editor.open(kept, sessions),
  });
  // Opened once the host is on the page, so it is scaled to fit it.
  requestAnimationFrame(() => editor.open(kept, sessions));
  return host;
}

/** A busy afternoon: two at work, one asking, one idle, and a week behind them. */
export const Busy = { render: () => board(DEFAULT_BOARD, sampleSessionBoard(NOW)) };

/** Everyone gone home: nothing working, asking or idle, the week ended and archived. */
export const Quiet = {
  render: () => {
    const sessions = sampleSessionBoard(NOW);
    return board(DEFAULT_BOARD, {
      ...sessions,
      stages: { ...sessions.stages, working: [], asking: [], idle: [] },
      counts: { ...sessions.counts, working: 0, asking: 0, idle: 0 },
    });
  },
};

/** A first run, before any session: empty columns and a flat chart. */
export const Empty = { render: () => board(DEFAULT_BOARD, emptySessionBoard(NOW)) };

/** Title, aside and chart wiped off; the notes stay, since they are the sessions. */
export const Wiped = { render: () => board(wipeBoard(), sampleSessionBoard(NOW)) };
