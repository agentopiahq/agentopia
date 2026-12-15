'use client';

import { type ReactNode, useEffect, useMemo, useState } from 'react';

import { PHASE_LABELS, type PlaybackStep, playBus, summarize } from '@/docs/playback';

interface Recording {
  name: string;
  label: string;
  text: string;
}

/** How long each line shows while playing, in ms. */
const PLAY_STEP_MS = 1200;

const PHASE_TONES: Record<string, string> = {
  working: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  waiting_on_user: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  awaiting_approval: 'bg-amber-500/20 text-amber-800 dark:text-amber-300',
  compacting: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  closed: 'bg-fd-muted text-fd-muted-foreground',
  empty: 'bg-fd-muted text-fd-muted-foreground',
};

function pretty(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function Panel({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col rounded-lg border bg-fd-card">
      <header className="border-b px-3 py-2">
        <h4 className="text-sm font-semibold">{title}</h4>
        <p className="text-xs text-fd-muted-foreground">{note}</p>
      </header>
      <div className="min-h-0 flex-1 overflow-auto p-3 text-xs">{children}</div>
    </section>
  );
}

function Code({ children }: { children: string }) {
  return (
    <pre className="font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap">
      {children}
    </pre>
  );
}

function Desk({ step }: { step: PlaybackStep }) {
  const desk = summarize(step.state);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2 py-0.5 font-medium ${PHASE_TONES[desk.phase]}`}>
          {PHASE_LABELS[desk.phase]}
        </span>
        {desk.name ? (
          <span className="truncate text-fd-muted-foreground">“{desk.name}”</span>
        ) : null}
      </div>
      {desk.workers.length === 0 ? (
        <p className="text-fd-muted-foreground">Nobody at the desk.</p>
      ) : (
        <ul className="space-y-2">
          {desk.workers.map((worker) => (
            <li key={worker.id} className="rounded-md border px-2 py-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">
                  {worker.role === 'lead'
                    ? 'Lead'
                    : `Helper${worker.type ? ` (${worker.type})` : ''}`}
                </span>
                <span className="text-fd-muted-foreground">
                  {worker.toolCount} done{worker.failures ? `, ${worker.failures} failed` : ''}
                </span>
              </div>
              {worker.running.length > 0 ? (
                <ul className="mt-1 space-y-0.5 font-mono text-[11px]">
                  {worker.running.map((call) => (
                    <li key={call} className="truncate">
                      ⏵ {call}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <p className="text-fd-muted-foreground">
        {desk.turns} turns finished · {desk.approvals} asks · {desk.failures} failures
      </p>
    </div>
  );
}

/** The playground itself: a recording picker, step controls, and the three views of one line. */
export default function BusPlaygroundClient({ recordings }: { recordings: Recording[] }) {
  const [picked, setPicked] = useState(0);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const steps = useMemo(() => playBus(recordings[picked].text), [recordings, picked]);
  const last = steps.length - 1;
  const step = steps[Math.min(at, last)];
  // Playing stops on the last line, however it got there.
  const running = playing && at < last;

  useEffect(() => {
    if (!running) {
      return;
    }
    const timer = setTimeout(() => setAt((i) => i + 1), PLAY_STEP_MS);
    return () => clearTimeout(timer);
  }, [running, at]);

  const pick = (index: number) => {
    setPicked(index);
    setAt(0);
    setPlaying(false);
  };

  const button =
    'rounded-md border px-2.5 py-1 text-sm font-medium hover:bg-fd-accent disabled:opacity-40 disabled:hover:bg-transparent';

  return (
    <div className="not-prose my-6 space-y-3 rounded-xl border bg-fd-background p-3">
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Recordings">
        {recordings.map((recording, index) => (
          <button
            key={recording.name}
            role="tab"
            aria-selected={index === picked}
            onClick={() => pick(index)}
            className={`rounded-full px-3 py-1 text-sm ${
              index === picked
                ? 'bg-fd-primary text-fd-primary-foreground'
                : 'bg-fd-muted text-fd-muted-foreground hover:text-fd-foreground'
            }`}
          >
            {recording.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button className={button} onClick={() => setAt((i) => i - 1)} disabled={at === 0}>
          ← Back
        </button>
        <button
          className={button}
          onClick={() => {
            if (at >= last) {
              setAt(0);
            }
            setPlaying(!running);
          }}
        >
          {running ? 'Pause' : at >= last ? 'Replay' : 'Play'}
        </button>
        <button className={button} onClick={() => setAt((i) => i + 1)} disabled={at >= last}>
          Next →
        </button>
        <div className="flex flex-1 items-center gap-1" aria-label="Lines of the recording">
          {steps.map((s, index) => (
            <button
              key={index}
              title={'ev' in s.record ? s.record.ev : ''}
              aria-label={`Line ${index + 1}`}
              onClick={() => {
                setAt(index);
                setPlaying(false);
              }}
              className={`h-2.5 flex-1 rounded-full transition-colors ${
                index === at
                  ? 'bg-fd-primary'
                  : s.event?.tool?.status === 'failed'
                    ? 'bg-red-400/70'
                    : index < at
                      ? 'bg-fd-primary/35'
                      : 'bg-fd-muted-foreground/20'
              }`}
            />
          ))}
        </div>
        <span className="text-xs text-fd-muted-foreground tabular-nums">
          line {at + 1} of {steps.length}
        </span>
      </div>

      <div className="grid gap-3 md:h-80 md:grid-cols-3">
        <Panel title="1. Bus line" note="What the hook wrote">
          <Code>{pretty(step.record)}</Code>
        </Panel>
        <Panel title="2. Event" note="What the adapter makes of it">
          {step.event ? (
            <Code>{pretty(step.event)}</Code>
          ) : (
            <p className="text-fd-muted-foreground">
              {'harness' in step.record
                ? 'The session header: written once by agentopia, it names the harness. No event.'
                : 'Nothing to stage for this record.'}
            </p>
          )}
        </Panel>
        <Panel title="3. Desk" note="The session, as the reducer leaves it">
          <Desk step={step} />
        </Panel>
      </div>
    </div>
  );
}
