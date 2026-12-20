import {
  type HarnessLimits,
  type LimitsChart,
  type LimitsPoint,
  type LimitsReport,
  type LimitsView,
  limitsChart,
  windowName,
} from '@agentopia/core';

import { FONT } from './kit/iso';
import { MAT, SHEET } from './kit/palette';
import {
  ScreenWindow,
  pickTab,
  planName,
  refreshedText,
  screenWindows,
  windowTitle,
} from './limits';
import { loadingDoodle } from './loadingDoodle';

/**
 * The plan usage panel: what opens when the projection screen is clicked.
 *
 * A tab per agent the office reads, a refresh button, and when it was last
 * read. Under them the current period, a bar per window of the plan (the
 * five-hour session where there is one, the week, a model's own week), each
 * labelled by the plan's own window. Under that the past year from what the
 * office kept, a bar per window or per month (the average of the windows
 * that closed in it, its highest marked), the overall limit beside any
 * model's own.
 */

export interface LimitsPanelOptions {
  /** The agent picked, so the screen shows it too. */
  onTab: (harness: string) => void;
  /** Ask the agents now; resolves when they answered. */
  onRefresh: (harness: string) => Promise<void>;
}

const VIEWS: Array<{ view: LimitsView; label: string }> = [
  { view: 'weeks', label: 'Weeks' },
  { view: 'months', label: 'Months' },
];

const BLUE = '#2f5fb0';
/** Each series of the chart, in order: the overall limit, then each model's own. */
const SERIES_FILLS = [MAT.cobalt.m, MAT.mint.m, MAT.mustard.m, MAT.tomato.l];
/** Each share of a window's bar. */
const SHARE_FILLS = [MAT.cobalt.m, MAT.mint.m, MAT.mustard.m, MAT.graphite.l];

const HAND = FONT.hand.replace(/"/g, "'");
const TITLE = FONT.title.replace(/"/g, "'");

const esc = (text: string): string =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c
  );

const css = (el: HTMLElement, text: string): void => {
  el.style.cssText = text;
};

/** Minutes east of UTC where the viewer is, at a moment. */
const localOffset = (at: number): number => -new Date(at).getTimezoneOffset();

/** A chart point's label: the day its window reset, or its month. */
export function pointLabel(view: LimitsView, point: LimitsPoint): string {
  if (view === 'months') {
    const [y, m] = point.key.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short' });
  }
  return new Date(point.end).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function button(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.title = title;
  b.setAttribute('aria-label', title);
  css(
    b,
    `height:32px;padding:0 14px;border:1.5px solid ${SHEET.ink};border-radius:999px;` +
      `background:${SHEET.paper};color:${SHEET.ink};font:700 17px/1 ${FONT.hand};` +
      `cursor:pointer;box-shadow:0 2px 0 ${SHEET.ink};`
  );
  b.addEventListener('click', onClick);
  return b;
}

export class LimitsPanel {
  private readonly overlay: HTMLDivElement;
  private readonly body: HTMLDivElement;
  private readonly subtitle = document.createElement('div');
  private readonly agentTabs = document.createElement('div');
  private readonly refreshButton: HTMLButtonElement;
  private report: LimitsReport | null = null;
  private status: 'reading' | 'none' = 'reading';
  private tab: string | null = null;
  private view: LimitsView = 'weeks';
  private refreshing = false;
  /** Said on the refresh button for a moment after a refresh that found nothing newer. */
  private upToDate = false;
  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      this.close();
    }
  };
  private readonly onResize = (): void => this.render();

  constructor(
    host: HTMLElement,
    private readonly options: LimitsPanelOptions
  ) {
    this.overlay = document.createElement('div');
    css(
      this.overlay,
      'position:absolute;inset:0;z-index:5;display:none;align-items:center;justify-content:center;' +
        'padding:16px;box-sizing:border-box;' +
        'background:rgba(250,247,238,0.72);backdrop-filter:blur(1.5px);'
    );
    this.overlay.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.target === this.overlay) {
        this.close();
      }
    });
    this.overlay.addEventListener('wheel', (e) => e.stopPropagation());

    const card = document.createElement('div');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Plan usage');
    css(
      card,
      `width:min(1040px,100%);max-height:100%;display:flex;flex-direction:column;` +
        `background:${SHEET.paper};border:2.5px solid ${SHEET.ink};border-radius:14px;` +
        `box-shadow:5px 6px 0 ${SHEET.ink};color:${SHEET.ink};font-family:${FONT.hand};` +
        'text-align:left;line-height:normal;overflow:hidden;box-sizing:border-box;'
    );

    const head = document.createElement('div');
    css(
      head,
      'display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px;' +
        `padding:20px 24px 14px;border-bottom:2px solid ${SHEET.ink};`
    );
    const titles = document.createElement('div');
    titles.innerHTML = `<div style="font:400 34px/1 ${TITLE};">Plan usage</div>`;
    css(this.subtitle, `font:400 18px/1.3 ${FONT.hand};color:${SHEET.lead};margin-top:6px;`);
    titles.appendChild(this.subtitle);
    const controls = document.createElement('div');
    css(controls, 'display:flex;flex-wrap:wrap;gap:6px;align-items:center;');
    css(this.agentTabs, 'display:flex;flex-wrap:wrap;gap:6px;');
    this.refreshButton = button('↻ refresh', 'Read the agent’s plan usage again now', () => {
      void this.refresh();
    });
    controls.append(
      this.agentTabs,
      this.refreshButton,
      button('done', 'Close plan usage', () => this.close())
    );
    head.append(titles, controls);

    this.body = document.createElement('div');
    css(
      this.body,
      'overflow-y:auto;scrollbar-gutter:stable;padding:18px 24px 22px;' +
        `scrollbar-width:thin;scrollbar-color:${SHEET.lead}80 transparent;`
    );
    card.append(head, this.body);
    this.overlay.appendChild(card);
    host.appendChild(this.overlay);
  }

  get isOpen(): boolean {
    return this.overlay.style.display !== 'none';
  }

  open(tab: string | null): void {
    this.tab = tab;
    this.overlay.style.display = 'flex';
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('resize', this.onResize);
    this.render();
    this.body.scrollTop = 0;
  }

  close(): void {
    if (!this.isOpen) {
      return;
    }
    this.overlay.style.display = 'none';
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('resize', this.onResize);
  }

  /** A new report, or why there is none; redrawn at once if open. */
  update(report: LimitsReport | 'reading' | 'none'): void {
    if (typeof report === 'object') {
      this.report = report;
    } else {
      this.status = report;
    }
    if (this.isOpen) {
      this.render();
    }
  }

  private async refresh(): Promise<void> {
    const tab = this.current()?.harness;
    if (!tab || this.refreshing || this.report?.demo) {
      return;
    }
    const before = this.current()?.history?.latest?.readAt ?? null;
    this.refreshing = true;
    this.render();
    try {
      await this.options.onRefresh(tab);
    } finally {
      this.refreshing = false;
      // Asked within the last minute: the agent was not asked again, and says so.
      this.upToDate = (this.current()?.history?.latest?.readAt ?? null) === before;
      this.render();
      if (this.upToDate) {
        setTimeout(() => {
          this.upToDate = false;
          if (this.isOpen) {
            this.render();
          }
        }, 2500);
      }
    }
  }

  private current(): HarnessLimits | null {
    if (!this.report) {
      return null;
    }
    const tab = pickTab(this.report, this.tab);
    return this.report.harnesses.find((h) => h.harness === tab) ?? null;
  }

  private pick(harness: string): void {
    this.tab = harness;
    this.options.onTab(harness);
    this.render();
  }

  private render(): void {
    const h = this.current();
    const report = this.report;
    this.agentTabs.replaceChildren(
      ...(report?.harnesses ?? []).map((x) => {
        const b = button(x.label, `${x.label}'s plan usage`, () => this.pick(x.harness));
        const on = x.harness === h?.harness;
        b.style.background = on ? MAT.mustard.l : SHEET.paper;
        b.setAttribute('aria-pressed', String(on));
        return b;
      })
    );
    const reading = this.refreshing || Boolean(h?.reading);
    this.refreshButton.textContent = reading
      ? '↻ refreshing…'
      : this.upToDate
        ? '✓ up to date'
        : '↻ refresh';
    this.refreshButton.disabled = reading || !h || Boolean(report?.demo);
    this.refreshButton.style.opacity = this.refreshButton.disabled ? '0.55' : '1';
    if (!report || !h) {
      this.subtitle.textContent = "how much of each window your agents' plans allow is used";
      if (this.status === 'reading') {
        const doodle = loadingDoodle(
          "Reading your agents' plan usage… it takes a few seconds.",
          MAT.cobalt.d
        );
        doodle.style.margin = '36px 0';
        this.body.replaceChildren(doodle);
      } else {
        this.body.innerHTML = `<p style="font:400 22px/1.4 ${HAND};color:${SHEET.lead};margin:24px 0;">This office has no plan usage to show.</p>`;
      }
      return;
    }
    const now = report.generatedAt;
    const plan = planName(h.history?.plan ?? h.history?.latest?.plan);
    const refreshed = refreshedText(h.history?.latest?.readAt ?? null, now);
    this.subtitle.textContent = report.demo
      ? `a made-up year of plan usage: run agentopia to see yours · ${refreshed}`
      : [h.label, plan, refreshed].filter(Boolean).join(' · ');
    const windows = screenWindows(h, now);
    const top = this.body.scrollTop;
    const parts: HTMLElement[] = [];
    const asking = h.reading || h.checkedAt === null || this.refreshing;
    if (windows.length === 0 && asking) {
      const doodle = loadingDoodle(
        `Reading ${h.label}'s plan usage… it takes a few seconds.`,
        MAT.cobalt.d
      );
      doodle.style.margin = '18px 0 28px';
      parts.push(doodle);
    } else if (windows.length === 0) {
      const p = document.createElement('p');
      css(p, `font:400 20px/1.4 ${HAND};color:${SHEET.lead};margin:8px 0 18px;`);
      p.textContent = `${h.label} did not say how much of its plan is used. It may not be installed here, or not signed in to a plan.`;
      parts.push(p);
    } else {
      if (asking) {
        parts.push(this.stillAsking(h.label));
      }
      parts.push(this.windowsNow(windows));
    }
    parts.push(this.history(h, now));
    this.body.replaceChildren(...parts);
    this.body.scrollTop = top;
  }

  /** A strip over the cards while the agent is asked again: the boards' doodle, counting. */
  private stillAsking(label: string): HTMLElement {
    const box = document.createElement('div');
    css(
      box,
      'display:flex;align-items:center;gap:18px;margin:0 0 14px;padding:10px 16px;' +
        `background:#fffdf4;border:1px dashed ${SHEET.lead};`
    );
    const words = document.createElement('div');
    css(words, `font:400 18px/1.4 ${HAND};color:${SHEET.ink};`);
    words.textContent = `Reading ${label}'s plan usage again: these figures are from the last read.`;
    box.append(loadingDoodle('', MAT.cobalt.d, 30), words);
    return box;
  }

  /** The current period: a card per window. */
  private windowsNow(windows: ScreenWindow[]): HTMLElement {
    const grid = document.createElement('div');
    css(grid, 'display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:18px;');
    for (const w of windows) {
      const card = document.createElement('section');
      const used = Math.min(100, Math.max(0, w.used));
      const hot = used >= 80;
      const shares = w.shares && !hot ? w.shares : [{ label: '', percent: used }];
      let left = 0;
      const segs = shares
        .map((s, i) => {
          const width = Math.max(0, Math.min(100 - left, s.percent));
          const fill = hot ? MAT.tomato.m : SHARE_FILLS[i % SHARE_FILLS.length];
          const seg = `<span style="position:absolute;top:0;bottom:0;left:${left}%;width:${width}%;background:${fill};"></span>`;
          left += width;
          return seg;
        })
        .join('');
      const tick =
        w.elapsed === null
          ? ''
          : `<span title="where the window is now" style="position:absolute;top:-5px;bottom:-5px;left:${(w.elapsed * 100).toFixed(1)}%;border-left:2px solid ${MAT.graphite.d};"></span>`;
      const legend = (w.shares ?? [])
        .map(
          (s, i) =>
            `<span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:10px;height:10px;border-radius:2px;background:${SHARE_FILLS[i % SHARE_FILLS.length]};border:1px solid ${SHEET.ink};"></span>${esc(s.label)} ${Math.round(s.percent)}%</span>`
        )
        .join('');
      card.innerHTML =
        `<div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px;">` +
        `<span style="font:700 19px/1.2 ${HAND};">${esc(w.title)}</span>` +
        `<span style="font:400 40px/1 ${TITLE};color:${hot ? MAT.tomato.d : BLUE};">${Math.round(w.used)}%</span></div>` +
        `<div style="position:relative;height:16px;margin:8px 0 8px;border:1.5px solid ${SHEET.ink};border-radius:4px;background:#e9e7df;">${segs}${tick}</div>` +
        `<div style="display:flex;justify-content:space-between;gap:10px;font:400 16px/1.3 ${HAND};color:${SHEET.lead};">` +
        `<span>${esc(w.note ?? '')}</span><span>${esc(w.resets)}</span></div>` +
        (legend
          ? `<div style="display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:6px;font:400 15px/1.3 ${HAND};color:${SHEET.ink};">${legend}</div>`
          : '');
      grid.appendChild(card);
    }
    return grid;
  }

  /** The past year: Weeks or Months, the overall limit beside any model's own. */
  private history(h: HarnessLimits, now: number): HTMLElement {
    const box = document.createElement('section');
    css(box, `margin-top:22px;padding-top:14px;border-top:1.5px dashed ${SHEET.lead};`);
    const bar = document.createElement('div');
    css(
      bar,
      'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;'
    );
    const heading = document.createElement('div');
    heading.innerHTML = `<span style="font:700 19px/1 ${HAND};color:${BLUE};">The past year</span>`;
    const toggle = document.createElement('div');
    css(toggle, 'display:flex;gap:6px;');
    for (const { view, label } of VIEWS) {
      const b = button(label, `By ${label.toLowerCase()}`, () => {
        this.view = view;
        this.render();
      });
      const on = view === this.view;
      b.style.background = on ? MAT.mustard.l : SHEET.paper;
      b.setAttribute('aria-pressed', String(on));
      toggle.appendChild(b);
    }
    bar.append(heading, toggle);
    box.appendChild(bar);
    const chart = h.history ? limitsChart(h.history, this.view, now, localOffset) : null;
    if (!chart || chart.points.length === 0) {
      const p = document.createElement('p');
      css(p, `font:400 18px/1.4 ${HAND};color:${SHEET.lead};margin:12px 0 0;`);
      p.textContent = `Nothing kept yet: agentopia keeps each of ${h.label}'s windows as it goes, so the year fills in from here.`;
      box.appendChild(p);
      return box;
    }
    box.appendChild(this.chart(chart));
    const legend = document.createElement('div');
    css(
      legend,
      `display:flex;flex-wrap:wrap;gap:4px 16px;margin-top:8px;font:400 15px/1.3 ${HAND};color:${SHEET.ink};`
    );
    legend.innerHTML =
      chart.series
        .map(
          (s, i) =>
            `<span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:10px;height:10px;border-radius:2px;background:${SERIES_FILLS[i % SERIES_FILLS.length]};border:1px solid ${SHEET.ink};"></span>${esc(windowTitle({ kind: s.kind, label: s.label, windowMs: this.seriesWindow(h, s.window) }))}</span>`
        )
        .join('') +
      (this.view === 'months'
        ? `<span style="color:${SHEET.lead};">each month the average of the windows that closed in it; the line marks its highest</span>`
        : `<span style="color:${SHEET.lead};">each window at its last reading; the open one is still filling</span>`);
    box.appendChild(legend);
    return box;
  }

  /** How long a series' window is, from the history. */
  private seriesWindow(h: HarnessLimits, window: string): number | null {
    return h.history?.periods.find((p) => p.window === window)?.windowMs ?? null;
  }

  /** The chart: a group of bars per window or month, 0 to 100%, scrolling sideways when long. */
  private chart(chart: LimitsChart): HTMLElement {
    const shown = Math.max(320, Math.min(960, (this.body.clientWidth || 1008) - 48));
    const H = shown < 600 ? 160 : 190;
    const axis = 52;
    const bottom = 26;
    const top = 10;
    const n = chart.series.length;
    // A readable width for each, as wide as fits up to a cap, so a short history stays bars.
    const least = this.view === 'weeks' ? 22 + n * 8 : 46;
    const slot = Math.min(least * 2.2, Math.max(least, (shown - axis - 48) / chart.points.length));
    const pad = 24;
    // The grid runs the whole width; a short history sits at its right end, the newest last.
    const content = Math.ceil(slot * chart.points.length + pad * 2);
    const W = Math.max(content, Math.floor(shown - axis - 8));
    const offset = W - content;
    const yOf = (v: number): number => top + (1 - Math.min(100, v) / 100) * (H - top - bottom);
    const every = Math.ceil(52 / slot);
    const ticks: string[] = [];
    const lines: string[] = [];
    for (let v = 0; v <= 100; v += 25) {
      const y = yOf(v);
      ticks.push(
        `<text x="${axis - 8}" y="${y + 5}" text-anchor="end" font-size="15" fill="${SHEET.lead}">${v}%</text>`
      );
      lines.push(
        `<line x1="0" x2="${W}" y1="${y}" y2="${y}" stroke="${SHEET.grid}" stroke-width="1.5"/>`
      );
    }
    const groups = chart.points.map((p, i) => {
      const x = offset + pad + i * slot + slot * 0.12;
      const w = (slot * 0.76) / Math.max(1, n);
      const bars = chart.series.map((s, j) => {
        const v = p.values[s.window];
        if (!v) {
          return '';
        }
        const bx = x + j * w;
        const y = yOf(v.used);
        const fill = SERIES_FILLS[j % SERIES_FILLS.length];
        const peak =
          this.view === 'months' && v.count > 1
            ? `<line x1="${bx}" x2="${bx + w}" y1="${yOf(v.peak)}" y2="${yOf(v.peak)}" stroke="${SHEET.ink}" stroke-width="2"/>`
            : '';
        return (
          // A window that went unused still shows, as a sliver on the baseline.
          (v.used >= 0
            ? `<rect x="${bx}" y="${Math.min(y, H - bottom - 3)}" width="${Math.max(2, w - 1)}" height="${Math.max(3, H - bottom - y)}" rx="2" fill="${fill}" ` +
              `fill-opacity="${p.open ? 0.45 : 1}" stroke="${SHEET.ink}" stroke-width="1.4"${p.open ? ' stroke-dasharray="3 2"' : ''}/>`
            : '') + peak
        );
      });
      const show = (chart.points.length - 1 - i) % every === 0;
      const label = pointLabel(this.view, p);
      const detail = chart.series
        .filter((s) => p.values[s.window])
        .map((s) => {
          const v = p.values[s.window];
          const name = s.kind === 'all' ? 'all' : s.label;
          return this.view === 'months'
            ? `${name} ${Math.round(v.used)}% avg, ${Math.round(v.peak)}% highest`
            : `${name} ${Math.round(v.used)}%`;
        })
        .join(', ');
      const span = this.view === 'weeks' ? `${windowName(p.end - p.start)} to ${label}` : label;
      return (
        `<g>${bars.join('')}` +
        (show
          ? `<text x="${x + slot * 0.38}" y="${H - 6}" text-anchor="middle" font-size="15" fill="${SHEET.ink}">${esc(label)}</text>`
          : '') +
        `<title>${esc(span)}${p.open ? ' (so far)' : ''}: ${esc(detail)}</title></g>`
      );
    });
    const font = `font-family:${HAND};font-weight:700;`;
    const wrap = document.createElement('div');
    css(wrap, 'display:flex;align-items:stretch;margin-top:10px;');
    wrap.innerHTML =
      `<svg width="${axis}" height="${H}" aria-hidden="true" style="flex:none;display:block;${font}">${ticks.join('')}</svg>` +
      `<div data-scroll style="flex:1;min-width:0;overflow-x:auto;overflow-y:hidden;overscroll-behavior-x:contain;` +
      `scrollbar-width:thin;scrollbar-color:${SHEET.lead}80 transparent;">` +
      `<svg width="${W}" height="${H}" role="img" aria-label="Plan usage by ${this.view === 'weeks' ? 'window' : 'month'}" style="display:block;${font}">` +
      `${lines.join('')}<line x1="0" x2="${W}" y1="${H - bottom}" y2="${H - bottom}" stroke="${SHEET.ink}" stroke-width="2"/>` +
      `${groups.join('')}</svg></div>`;
    const scroller = wrap.querySelector<HTMLDivElement>('[data-scroll]');
    if (scroller) {
      requestAnimationFrame(() => {
        scroller.scrollLeft = scroller.scrollWidth;
      });
    }
    return wrap;
  }
}
