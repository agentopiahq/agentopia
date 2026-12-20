import { SESSION_STAGES, SessionBoardReport, emptySessionBoard } from '@agentopia/core';

import {
  BoardContent,
  CHART_COLUMN,
  DEFAULT_BOARD,
  INK_H,
  INK_W,
  STAGE_BLURBS,
  STAGE_COLOURS,
  STAGE_HEADS,
  ago,
  boardTitle,
  chartPoints,
  isoWeek,
  noteText,
} from './board';
import { FONT } from './kit/iso';
import { MAT, SHEET } from './kit/palette';
import { loadingDoodle, setDoodleProgress } from './loadingDoodle';

/**
 * The session board, up close. A click on the board in the office opens it
 * here, big enough to read: every session on a sticky note in its stage's
 * column, newest first, with how long ago it last did anything. The notes are
 * the sessions themselves, so they move on their own as the office's report
 * comes in (`setSessions`) and cannot be edited; the rest is yours: edit the
 * title and the aside, draw on it with the tray's three markers, rub marker
 * out with the eraser or clear it all, rub out the chart, or reset the lot.
 *
 * The board is laid out at the same proportions as the one in the room, so
 * marker drawn here lands in the same place there. Every change is handed to
 * `onChange` as it happens; the office redraws its board from that.
 */

type Tool = 'notes' | 'blue' | 'red' | 'green' | 'eraser';

const MARKERS: Record<Exclude<Tool, 'notes' | 'eraser'>, string> = {
  blue: '#2f5fb0',
  red: MAT.tomato.d,
  green: '#2f8a4a',
};

/** The ink canvas's backing store is this much finer than its layout size. */
const INK_DENSITY = 2;
/** The board's layout: the header band, and the column area under it. */
const HEAD_H = 81;
const MARGIN = 17;
/** The chart of sessions a day: its height on the board, and a day. */
const CHART_H = 112;
const DAY_MS = 86_400_000;

export interface BoardEditorOptions {
  onChange: (board: BoardContent, ink: HTMLCanvasElement | null) => void;
  onClose: () => void;
}

const css = (el: HTMLElement, text: string): void => {
  el.style.cssText = text;
};

function button(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.title = title;
  b.setAttribute('aria-label', title);
  css(
    b,
    `height:32px;padding:0 12px;border:1.5px solid ${SHEET.ink};border-radius:999px;` +
      `background:${SHEET.paper};color:${SHEET.ink};font:700 17px/1 ${FONT.hand};` +
      `cursor:pointer;box-shadow:0 2px 0 ${SHEET.ink};`
  );
  b.addEventListener('click', onClick);
  return b;
}

export class BoardEditor {
  private readonly overlay: HTMLDivElement;
  private readonly frame: HTMLDivElement;
  private readonly board: HTMLDivElement;
  private readonly ink: HTMLCanvasElement;
  private readonly columns: HTMLDivElement[] = [];
  private readonly heads: HTMLDivElement[] = [];
  private readonly title: HTMLDivElement;
  private readonly tag: HTMLDivElement;
  private readonly chart: HTMLDivElement;
  private readonly chartW: number;
  private readonly tools = new Map<Tool, HTMLButtonElement>();
  private content: BoardContent = DEFAULT_BOARD;
  private sessions: SessionBoardReport = emptySessionBoard(0);
  /** Shown over the columns while the sessions are still being read. */
  private readonly reading: HTMLDivElement;
  private readonly readingDoodle: HTMLDivElement;
  private readonly since = document.createElement('div');
  private isReading = false;
  private tool: Tool = 'notes';
  private inkDirty = false;
  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      this.close();
    }
  };
  private readonly onResize = (): void => this.fit();

  constructor(
    private readonly host: HTMLElement,
    private readonly options: BoardEditorOptions
  ) {
    this.overlay = document.createElement('div');
    css(
      this.overlay,
      'position:absolute;inset:0;z-index:5;display:none;align-items:center;justify-content:center;' +
        'background:rgba(250,247,238,0.72);backdrop-filter:blur(1.5px);'
    );
    this.overlay.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.target === this.overlay) {
        this.close();
      }
    });

    // The aluminium frame, the board in it, and the marker tray under it.
    this.frame = document.createElement('div');
    css(
      this.frame,
      'display:flex;flex-direction:column;align-items:center;gap:10px;transform-origin:center;'
    );
    const rim = document.createElement('div');
    css(
      rim,
      `padding:9px;border:2.5px solid ${SHEET.ink};border-radius:6px;background:${MAT.alu.m};` +
        `box-shadow:4px 5px 0 ${SHEET.ink};`
    );
    this.board = document.createElement('div');
    css(
      this.board,
      `position:relative;width:${INK_W}px;height:${INK_H}px;background:#fbfcfa;` +
        `border:1px solid ${SHEET.lead};overflow:hidden;font-family:${FONT.hand};`
    );
    rim.appendChild(this.board);

    this.title = this.editable(28, MARKERS.blue, 'left', 'Title', (text) => {
      this.content = { ...this.content, title: text.slice(0, 40) };
      this.changed();
    });
    this.tag = this.editable(20, MAT.tomato.d, 'right', 'Aside', (text) => {
      this.content = { ...this.content, tag: text.slice(0, 24) };
      this.changed();
    });
    this.board.append(this.title, this.tag);
    // How far back the sessions go, under the title.
    css(
      this.since,
      `position:absolute;top:52px;left:${MARGIN + 8}px;font:400 15px/1.2 ${FONT.hand};` +
        `color:${SHEET.lead};pointer-events:none;`
    );
    this.board.append(this.since);

    // The ruled columns, one a stage.
    const colW = (INK_W - MARGIN * 2) / SESSION_STAGES.length;
    const rule = document.createElement('div');
    css(
      rule,
      `position:absolute;left:${MARGIN}px;right:${MARGIN}px;top:${HEAD_H}px;height:0;` +
        `border-top:2px solid ${MARKERS.blue};`
    );
    this.board.appendChild(rule);
    SESSION_STAGES.forEach((stage, c) => {
      const col = document.createElement('div');
      css(
        col,
        `position:absolute;top:${HEAD_H + 4}px;bottom:10px;left:${MARGIN + c * colW}px;width:${colW}px;` +
          'display:flex;flex-direction:column;align-items:center;' +
          (c > 0 ? `border-left:2px solid ${MARKERS.blue};` : '')
      );
      const label = document.createElement('div');
      label.title = STAGE_BLURBS[stage];
      css(label, `font:700 17px/1.4 ${FONT.hand};color:${MAT.graphite.d};letter-spacing:1px;`);
      const notes = document.createElement('div');
      css(
        notes,
        'flex:1;width:100%;display:grid;grid-template-columns:1fr 1fr;align-content:start;' +
          'justify-items:center;gap:8px 4px;padding:4px 8px;overflow-y:auto;'
      );
      col.append(label, notes);
      this.board.appendChild(col);
      this.columns.push(notes);
      this.heads.push(label);
    });

    // While the sessions are still being read, a card taped over the middle
    // columns, where the board counts them up by hand (as the room's board does).
    this.reading = document.createElement('div');
    css(
      this.reading,
      `position:absolute;left:50%;top:${HEAD_H + 56}px;width:300px;margin-left:-150px;z-index:1;` +
        'display:none;flex-direction:column;align-items:center;padding:30px 0 18px;' +
        `background:#fffdf4;border:1px solid ${SHEET.lead};transform:rotate(-1.2deg);` +
        'box-shadow:3px 5px 8px rgba(31,29,26,0.22);'
    );
    const tape = document.createElement('div');
    css(
      tape,
      `position:absolute;top:-12px;left:50%;width:96px;height:26px;margin-left:-48px;` +
        `background:${MAT.mustard.l};opacity:0.8;transform:rotate(2deg);`
    );
    this.readingDoodle = loadingDoodle('reading sessions…', MARKERS.blue, 64);
    this.reading.append(tape, this.readingDoodle);
    this.board.appendChild(this.reading);

    // The chart of sessions a day, where the room's board has it, and a tab to rub it out.
    this.chart = document.createElement('div');
    const cx = MARGIN + CHART_COLUMN * colW + 18;
    this.chartW = colW - 36;
    css(
      this.chart,
      `position:absolute;left:${cx}px;bottom:16px;width:${this.chartW}px;height:${CHART_H}px;` +
        `background:#fbfcfa;`
    );
    const rub = button('×', 'Rub out the chart', () => {
      this.content = { ...this.content, chart: false };
      this.changed();
      this.renderNotes();
      this.renderChart();
    });
    css(
      rub,
      `position:absolute;right:-10px;top:-10px;width:22px;height:22px;padding:0;border-radius:50%;` +
        `border:1.5px solid ${SHEET.ink};background:${SHEET.paper};font:700 14px/1 ${FONT.hand};cursor:pointer;`
    );
    this.chart.appendChild(rub);
    this.board.appendChild(this.chart);

    // The marker layer over everything, live only while a marker is in hand.
    this.ink = document.createElement('canvas');
    this.ink.width = INK_W * INK_DENSITY;
    this.ink.height = INK_H * INK_DENSITY;
    css(this.ink, 'position:absolute;inset:0;width:100%;height:100%;touch-action:none;');
    this.listenInk();
    this.board.appendChild(this.ink);

    const tray = document.createElement('div');
    css(tray, 'display:flex;flex-wrap:wrap;justify-content:center;gap:6px;max-width:980px;');
    const tool = (t: Tool, label: string, title: string, color?: string): HTMLButtonElement => {
      const b = button(label, title, () => this.setTool(t));
      if (color) {
        b.style.color = color;
      }
      this.tools.set(t, b);
      return b;
    };
    tray.append(
      tool('notes', '↖ pointer', 'Put the marker down: click the title or the aside to edit it'),
      tool('blue', '● blue', 'Draw in blue marker', MARKERS.blue),
      tool('red', '● red', 'Draw in red marker', MARKERS.red),
      tool('green', '● green', 'Draw in green marker', MARKERS.green),
      tool('eraser', '▭ eraser', 'Rub out marker'),
      button('clear drawing', 'Rub out everything drawn in marker', () => {
        this.clearInk();
        this.content = { ...this.content, ink: null };
        this.changed();
      }),
      button('reset', 'Put the title, aside and chart back, and clear the drawing', () =>
        this.load(DEFAULT_BOARD)
      ),
      button('done', 'Close the board', () => this.close())
    );
    this.frame.append(rim, tray);
    this.overlay.appendChild(this.frame);
    host.appendChild(this.overlay);
  }

  get isOpen(): boolean {
    return this.overlay.style.display !== 'none';
  }

  open(
    content: BoardContent,
    sessions: SessionBoardReport,
    reading = false,
    progress: number | null = null
  ): void {
    this.overlay.style.display = 'flex';
    this.sessions = sessions;
    this.showReading(reading, progress);
    this.load(content, false);
    this.setTool('notes');
    this.fit();
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('resize', this.onResize);
  }

  close(): void {
    if (!this.isOpen) {
      return;
    }
    this.flushInk();
    this.overlay.style.display = 'none';
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('resize', this.onResize);
    this.options.onClose();
  }

  /** The sessions moved (or are still being read): their notes follow, wherever the board is open. */
  setSessions(sessions: SessionBoardReport, reading = false, progress: number | null = null): void {
    this.sessions = sessions;
    this.showReading(reading, progress);
    if (this.isOpen) {
      this.renderNotes();
      this.renderChart();
    }
  }

  /** The card saying the sessions are still being read, in place of the chart, or neither. */
  private showReading(reading: boolean, progress: number | null = null): void {
    this.isReading = reading;
    this.reading.style.display = reading ? 'flex' : 'none';
    setDoodleProgress(this.readingDoodle, reading ? progress : null);
  }

  /** Show a board; `announce` hands it to the office too (a wipe, a reset). */
  private load(content: BoardContent, announce = true): void {
    this.content = content;
    // Lettered as the office letters it: a sprint is this week's.
    this.title.textContent = boardTitle(content.title, isoWeek(this.sessions.at));
    this.tag.textContent = content.tag;
    this.renderNotes();
    this.renderChart();
    this.clearInk();
    if (content.ink) {
      const img = new Image();
      img.onload = (): void => {
        const g = this.ink.getContext('2d');
        g?.drawImage(img, 0, 0, this.ink.width, this.ink.height);
      };
      img.src = content.ink;
    }
    if (announce) {
      this.changed(content.ink ? undefined : null);
    }
  }

  /** Scale the board to the window, never past its own size. */
  private fit(): void {
    const w = this.host.clientWidth - 32;
    const h = this.host.clientHeight - 32;
    const scale = Math.min(1.25, w / (INK_W + 30), h / (INK_H + 80));
    this.frame.style.transform = `scale(${Math.max(0.3, scale)})`;
  }

  private changed(ink?: HTMLCanvasElement | null): void {
    this.options.onChange(
      this.content,
      ink === undefined ? (this.content.ink ? this.ink : null) : ink
    );
  }

  private editable(
    size: number,
    color: string,
    align: 'left' | 'right',
    label: string,
    onInput: (text: string) => void
  ): HTMLDivElement {
    const el = document.createElement('div');
    el.contentEditable = 'plaintext-only';
    el.setAttribute('aria-label', label);
    el.spellcheck = false;
    css(
      el,
      `position:absolute;top:14px;${align}:${MARGIN + 6}px;max-width:45%;min-width:40px;min-height:1.2em;` +
        `font:700 ${size}px/1.2 ${FONT.hand};color:${color};outline:none;white-space:nowrap;overflow:hidden;` +
        `cursor:text;border-radius:4px;`
    );
    el.title = `Click to edit the ${label.toLowerCase()}`;
    // Outlined under the pointer and while typing, so it reads as something to click and type in.
    const ring = (on: boolean): void => {
      el.style.outline =
        on || document.activeElement === el ? `1.5px dashed ${SHEET.lead}` : 'none';
    };
    el.addEventListener('mouseenter', () => ring(true));
    el.addEventListener('mouseleave', () => ring(false));
    el.addEventListener('focus', () => ring(true));
    el.addEventListener('blur', () => ring(false));
    el.addEventListener('input', () => onInput(el.textContent ?? ''));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        el.blur();
      }
    });
    return el;
  }

  private renderNotes(): void {
    const now = this.sessions.at;
    const since = this.sessions.since;
    this.since.textContent =
      since === undefined
        ? ''
        : `sessions written since ${new Date(since).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
    SESSION_STAGES.forEach((stage, c) => {
      const cards = this.sessions.stages[stage];
      const total = this.sessions.counts[stage];
      this.heads[c].textContent =
        total > 0 ? `${STAGE_HEADS[stage]} · ${total}` : STAGE_HEADS[stage];
      const notes = cards.map((card, i) => {
        const note = document.createElement('div');
        const tilt = (((c * 7 + i * 3) % 5) - 2) * 1.2;
        note.title = `${noteText(card)}\n${STAGE_BLURBS[stage]}, ${ago(now - card.at)}`;
        note.dataset.bus = card.bus;
        css(
          note,
          `position:relative;width:84px;height:70px;background:${STAGE_COLOURS[stage]};` +
            `box-shadow:1px 3px 4px rgba(31,29,26,0.25);transform:rotate(${tilt}deg);` +
            'display:flex;flex-direction:column;'
        );
        const strip = document.createElement('div');
        css(strip, 'height:8px;background:rgba(0,0,0,0.07);flex:none;');
        const text = document.createElement('div');
        // Cut to what three lines hold, so no clipped fourth line peeks out under them.
        const words = noteText(card);
        text.textContent = words.length > 34 ? `${words.slice(0, 32).trimEnd()}…` : words;
        css(
          text,
          `flex:none;max-height:3.6em;margin:2px 6px 0;font:700 13px/1.2 ${FONT.hand};` +
            `color:${card.name ? MAT.graphite.d : SHEET.lead};overflow:hidden;word-break:break-word;`
        );
        const when = document.createElement('div');
        when.textContent = ago(now - card.at);
        css(
          when,
          `flex:none;margin-top:auto;padding:0 6px 3px;text-align:right;` +
            `font:700 11px/1 ${FONT.hand};color:${SHEET.lead};`
        );
        note.append(strip, text, when);
        return note;
      });
      const more = total - cards.length;
      if (more > 0) {
        const tail = document.createElement('div');
        tail.textContent = `+${more} more`;
        css(
          tail,
          `grid-column:1 / -1;font:700 15px/1.4 ${FONT.hand};color:${SHEET.lead};padding-bottom:4px;`
        );
        notes.push(tail);
      }
      this.columns[c].replaceChildren(...notes);
      // Under the chart, the idle column's notes stop short of it.
      this.columns[c].style.marginBottom =
        c === CHART_COLUMN && this.content.chart ? `${CHART_H + 28}px` : '0';
    });
  }

  private renderChart(): void {
    this.chart.style.display = this.content.chart && !this.isReading ? 'block' : 'none';
    const days = this.sessions.days;
    const w = this.chartW;
    // The plot: a count over each day's dot, the week along the foot.
    const left = 8;
    const right = w - 8;
    const top = 34;
    const foot = CHART_H - 22;
    const pts = chartPoints(days).map(([u, v], i): [number, number, number] => [
      left + 6 + u * (right - left - 12),
      foot - 4 - v * (foot - top - 4),
      days[i] ?? 0,
    ]);
    const font = `font-family:${FONT.hand.replace(/"/g, "'")};font-weight:700`;
    const label = (
      x: number,
      y: number,
      text: string,
      anchor: string,
      size: number,
      fill: string
    ) =>
      `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" font-size="${size}" ` +
      `fill="${fill}" style="${font}">${text}</text>`;
    const day = (i: number): string =>
      new Date(this.sessions.at - (days.length - 1 - i) * DAY_MS).toLocaleDateString(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      });
    const svg =
      `<svg width="${w}" height="${CHART_H}" viewBox="0 0 ${w} ${CHART_H}" role="img" ` +
      `aria-label="Sessions started each day, the last ${days.length} days">` +
      label(left, 12, 'sessions started a day', 'start', 12, MAT.tomato.d) +
      `<polyline points="${left},${top - 6} ${left},${foot} ${right},${foot}" fill="none" ` +
      `stroke="${MAT.graphite.d}" stroke-width="1.6"/>` +
      `<polyline points="${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')}" ` +
      `fill="none" stroke="${MAT.tomato.d}" stroke-width="2.2"/>` +
      pts
        .map(
          ([x, y, n], i) =>
            `<g><title>${day(i)}: ${n} session${n === 1 ? '' : 's'}</title>` +
            `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6" fill="${MAT.tomato.d}"/>` +
            label(x, y - 6, String(n), 'middle', 10, MAT.graphite.d) +
            `</g>`
        )
        .join('') +
      label(left, CHART_H - 4, `${days.length} days ago`, 'start', 10, SHEET.lead) +
      label(right, CHART_H - 4, 'today', 'end', 10, SHEET.lead) +
      `</svg>`;
    const rub = this.chart.querySelector('button');
    this.chart.innerHTML = svg;
    if (rub) {
      this.chart.appendChild(rub);
    }
  }

  private setTool(t: Tool): void {
    this.tool = t;
    this.ink.style.pointerEvents = t === 'notes' ? 'none' : 'auto';
    this.ink.style.cursor = t === 'notes' ? 'default' : 'crosshair';
    for (const [k, b] of this.tools) {
      const on = k === t;
      b.style.background = on ? SHEET.ink : SHEET.paper;
      b.style.color = on
        ? SHEET.paper
        : k in MARKERS
          ? MARKERS[k as keyof typeof MARKERS]
          : SHEET.ink;
    }
  }

  private clearInk(): void {
    this.ink.getContext('2d')?.clearRect(0, 0, this.ink.width, this.ink.height);
  }

  private listenInk(): void {
    let last: [number, number] | null = null;
    const at = (e: PointerEvent): [number, number] => {
      const r = this.ink.getBoundingClientRect();
      return [
        ((e.clientX - r.left) / r.width) * this.ink.width,
        ((e.clientY - r.top) / r.height) * this.ink.height,
      ];
    };
    const stroke = (to: [number, number]): void => {
      const g = this.ink.getContext('2d');
      if (!g || !last) {
        return;
      }
      const erase = this.tool === 'eraser';
      g.save();
      g.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
      g.strokeStyle = erase ? '#000' : MARKERS[this.tool as keyof typeof MARKERS];
      g.lineWidth = (erase ? 24 : 4.5) * INK_DENSITY;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      g.moveTo(last[0], last[1]);
      g.lineTo(to[0] + (to[0] === last[0] && to[1] === last[1] ? 0.01 : 0), to[1]);
      g.stroke();
      g.restore();
      last = to;
      this.inkDirty = true;
      // The office's board follows the pen live; the stored copy waits for the lift.
      this.options.onChange(this.content, this.ink);
    };
    this.ink.addEventListener('pointerdown', (e) => {
      if (this.tool === 'notes') {
        return;
      }
      this.ink.setPointerCapture(e.pointerId);
      last = at(e);
      stroke(last);
    });
    this.ink.addEventListener('pointermove', (e) => {
      if (last) {
        stroke(at(e));
      }
    });
    const end = (): void => {
      last = null;
      this.flushInk();
    };
    this.ink.addEventListener('pointerup', end);
    this.ink.addEventListener('pointercancel', end);
  }

  /** Keep the drawing: as a PNG on the board, or nothing if it is all rubbed out. */
  private flushInk(): void {
    if (!this.inkDirty) {
      return;
    }
    this.inkDirty = false;
    const g = this.ink.getContext('2d');
    const data = g?.getImageData(0, 0, this.ink.width, this.ink.height).data;
    let any = false;
    if (data) {
      for (let i = 3; i < data.length; i += 16) {
        if (data[i] > 0) {
          any = true;
          break;
        }
      }
    }
    this.content = { ...this.content, ink: any ? this.ink.toDataURL('image/png') : null };
    this.changed(any ? this.ink : null);
  }
}
