# Usage counting and its cache

How the usage board and ledger count tokens from Claude Code's transcripts, what is kept in
`~/.agentopia/cache/usage/`, and why. The code is `reader.ts` (counting), `cache.ts` (the files)
and `follow.ts` (reading a file from where it was left).

## Goals

- **Exact.** Every response Claude Code made is counted once, never twice, never missed.
- **History, not disk.** Usage is what was spent. A session whose transcript is deleted later
  (Claude Code's cleanup, or by hand) stays in the ledger.
- **Fast at any size.** A restart, and every refresh, costs time in proportion to what was written
  since, not to the size of the history. Designed for 100K sessions.

## Knowns

Checked against a real `~/.claude/projects` (about 1,000 transcripts, 97K responses, 4 GB) in
December 2026.

- **One transcript per session**, `<project>/<session>.jsonl`, plus one per subagent under
  `<project>/<session>/subagents/` (a workflow's agents a folder or two further down). Transcripts
  are append-only JSONL.
- **One response, several lines.** Claude Code writes a line per content block, each carrying the
  same usage, usually one after another (75K of 75K repeats on the next response), very rarely with
  up to ~200 other responses between.
- **A response's key** is its API message id plus its request id. It is the same on every line of
  the response and on every copy of it.
- **Copies.** Forked, branched and resumed sessions copy earlier responses into their own
  transcript. About 17K of the 97K responses exist in more than one transcript (85 transcripts hold
  copies). A copy is the same API call, with the same key and the same token counts (136 differ
  only in output tokens, from a line written before the response finished): counting it again
  bills the call twice. The fork's own new calls (reading the copied history from the prompt cache)
  are separate responses with their own keys and are counted normally.
- **A copy keeps the original's timestamp.** Every copy is within 210 seconds of its original
  (different lines of one long response), and none falls in a different month.
- **A copy carries the new session's id**, not the original's, and no transcript line says which
  session it came from. The desktop app records a fork's parent in its own session files
  (`priorCliSessionIds`, `rewindEdges.parent`), but only for its own forks: 34 of the 54 session
  transcripts with copies. Terminal forks and resumes, and forked subagents, are not recorded.
- **Copies are not always at the start** of the transcript that holds them.
- **File creation time is unreliable** as a marker of copies: some transcripts' own lines predate
  the file (rewritten or copied files), and some forks happen within seconds.

## Assumptions

- **A copy keeps its original's timestamp, within 10 minutes.** Fingerprints are looked up by the
  month a response was made in, and a response within `MONTH_EDGE_MS` (10 minutes) of a month's edge
  in both months. If a future Claude Code re-stamped copies with the time of the fork, a copy of an
  older month's response would be counted again (forked history double-counted: about 6% on the
  data above). There is no cheap check for this; it would show as the ledger running high.
- **The first line of a response counts.** When its lines disagree (output tokens, rarely), the
  first one read is counted, as before this cache existed.
- **8-byte fingerprints don't collide.** Two of a hundred million responses share one about once in
  a few billion; if they did, one response would go uncounted.
- **Long-context tiers fall at one of `PROMPT_LINES`** (32K, 64K, 100K, 128K, 200K, 256K, 272K, 400K,
  500K, 1M), or at a line in the prices when the rows are read. Rows are split at every such line,
  so a row's responses all price the same way. A tier added later at another size prices rows read
  before it as if their prompts were all the size of the first one's.
- **A day is the day it was where you were.** Rows are by local day in the time zone they were read
  in, and stay on that day if the zone changes later.

## Decisions

- **Running totals, not responses.** Each transcript keeps a row per local day, session, agent,
  model, speed and side of every long-context line (`DayUsage`), with summed tokens and a request
  count. A report adds up rows (about 4K here), not responses. Prices are never stored: they are
  applied when a report is added up, so a price change reprices all history.
- **A byte offset is the watermark.** Each transcript keeps how far it was read (the end of its last
  whole line), its last 64 bytes, and its modified time. A file with the same size and time is
  trusted unread; one that grew is read on from the offset; one whose kept bytes are not where they
  were (rewritten) is read again from the start, its new responses known by fingerprint and its old
  rows kept. A timestamp would not say where in the file to start.
- **Every counted response is fingerprinted**, and a response is counted only if its fingerprint is
  new. Nothing depends on knowing a session was forked, since mostly nothing says so.
- **Fingerprints are filed by the month the response was made in (UTC)**, and a month's are loaded
  only when a response from that month is read. Normal work only reads this month's; a fork or
  resume that copies October's history loads October's, once. Nothing else is loaded.
- **A copied response counts in the transcript it was first written to.** New transcripts are read
  oldest first (by file creation time) so the original is read before its copies. This only decides
  which session a response is shown under, never whether it counts.
- **One file per month, by session start.** `<harness>-<YYYY-MM>.json` holds the transcripts of the
  sessions that started that month (a session's start is its earliest transcript's creation), with
  their watermarks, rows, names and directories. A session running into the next month stays in its
  start month. Past months are rewritten only when one of their sessions is.
  `<harness>-<YYYY-MM>.seen` holds the fingerprints of the responses made that month, 8 bytes each.
- **Kept for good.** A deleted transcript keeps its rows. Nothing here is thrown away on an upgrade:
  a month file of another shape (`SCHEMA` in `cache.ts`) is passed over, which would lose the
  history of deleted sessions, so a change to the shape must come with a way to read the old one.
- **The first read goes oldest first, and keeps as it goes.** With no cache (the first run after an
  upgrade) every transcript on disk is read, in the order the files were made: that is what puts a
  copied response under the session that made it, at no extra cost. Each month's sessions are kept
  as soon as they are read (and every `CHECKPOINT_MS`, 30 seconds, within a long month), and the
  fingerprints of every month but the one being read and this one are let go of from memory once
  kept, so a stopped read picks up where it got to and memory stays at about a month's worth.
  Reading newest first was weighed and turned down: a fork would be read before what it copied, so
  copies would have to be held back and settled at the end, kept on disk meanwhile, and leaned on
  file creation times; this month's figures arriving last is the price.
- **A long read reports as it goes.** A report waits up to `REPORT_WAIT_MS` (a second) for a read;
  a longer one answers with what is counted so far and `loading`: bytes read of bytes to read, and
  `through`, the moment before which every response is counted (the creation time of the next file
  to read: its own responses come after, and copies are of ones counted already). The board shows
  how far it has got rather than today's figures, which come last; the ledger shows the history so
  far, whole up to `through`.
- **Rows before fingerprints.** A save writes the month files, then the fingerprint files: a crash
  between the two can at worst count a later copy again, never leave a response uncounted.
- **Old transcripts are looked at less often.** A refresh looks only at transcripts that changed
  within `RECENT_MS` (an hour), and under sessions that did; every transcript is looked at on a full
  scan every `FULL_SCAN_MS` (10 minutes) and on the first refresh after a start.
- **The board shows the last year; nothing is deleted.** The report leaves out usage from before
  `USAGE_WINDOW_MS` (a year) ago, all-time total included, and says from when (`since`). A transcript
  not yet read and last written before then is never opened, which bounds the first read for anyone
  with years of transcripts kept; it is stat'd again only on full scans, and read if resumed. What
  was counted already stays in the cache and in memory, older than a year or not: only the report
  leaves it out, so lengthening the window later shows it again.

## Measured

On the data above: a first read with no cache takes 11 s (peak heap about 55 MB), a restart from
the cache 60 ms, and a report from what is in memory 20 ms. A first read stopped after 6 s and run
again finished with the same total, to the cent, as one never stopped. The cache is 1.3 MB: 3.8K rows and 97K fingerprints (0.8 MB).
A count from the cache matches a count from scratch exactly, and matches a count of every distinct
response key across all transcripts.
