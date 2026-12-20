# Agentopia for Codex

We believe making things should feel like joy, not a race. As AI agents take on more of the work, we should get to enjoy the show. Agentopia turns each agent session into a desk in a cozy open-plan office in the browser. Each lead agent types away at its own desk, and its subagents join it as helpers. Their monitors pile up as the context fills, and a click shows the breakdown. When the agent needs your OK, it walks over and asks. A whiteboard on the wall tallies the tokens spent. Everything stays local. Pour a coffee and watch the office work.

This plugin is what lets the office see your Codex sessions: its hooks note what each one does.

## Install

With Node.js 20 or later:

```sh
npx agentopiahq start
```

`agentopia start` offers to install the plugin into Codex (`agentopia install` does it
without opening the office). It stages the plugin in a local marketplace under
`~/.agentopia/plugins/codex/` and adds it with `codex plugin add agentopia@agentopia`, so it
loads in the Codex CLI and the ChatGPT app alike, pinned to the Node that installed it.

**Then trust its hooks.** Codex runs a plugin's hooks only once you have reviewed them: open
`/hooks` in a Codex session (Settings > Hooks in the app) and trust agentopia's. Codex asks
again whenever the plugin changes, which an agentopia update does. `agentopia doctor` says
when hooks are waiting for review. Restart any Codex session that was already running.

## What it records, and where

On Codex's 14 lifecycle events (session start and end, each prompt, each tool call and its
result, subagents starting and stopping, approval requests, compaction, model requests,
interrupts), the hook runs `hooks/emit.mjs`, which appends one short JSON line to a file under
`~/.agentopia/sessions/` (or to `$AGENTOPIA_BUS` when the `agentopia codex` wrapper names one).
A line holds the event's name, time, session and subagent ids, the tool's name, and short
clipped snippets: the first 80 characters of a prompt, a file path, the first 70 characters
of a shell command, a subagent's task name, and the first 80 characters of a reply. To title
the desk, it reads the thread's name from Codex's own `~/.codex/session_index.jsonl`.

The plugin never uses the network, never blocks or changes a session, and prints nothing.
Its whole cost is starting Node, about 20 ms an event. The office's usage board and the
desks' monitors read Codex's own session files (`~/.codex/sessions/`) for token counts and
context; nothing leaves your machine. Deleting `~/.agentopia` removes every recording. See
the [privacy policy](https://www.agentopia.town/privacy).

To remove it, run `npx agentopiahq uninstall`, or `codex plugin remove agentopia@agentopia`.

## For contributors

`hooks/emit.mjs` is `plugins/claude/hooks/emit.mjs` with `HARNESS` set to `codex`; a test
keeps the two identical otherwise, so change the Claude copy and copy it here.
`plugins/claude/README.md` covers its constraints and the fields it writes. What Codex adds:

- Codex fires no failure event: a `PostToolUse` whose output starts `Exit code: N` with N not
  0 is recorded with `ok: false`.
- `apply_patch` carries the patch, not a path: the emitter names the first file it touches.
- Codex has no flag to load a plugin from a folder, so `agentopia codex` passes the hooks in
  as `-c hooks.<Event>=...` overrides. Codex asks for those to be trusted too.
- A recorded session is `packages/core/fixtures/07-codex-session.jsonl`.
