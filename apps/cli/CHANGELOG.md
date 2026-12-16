# agentopiahq

## `0.8.0` - 2026-12-15

### Minor Changes

- [#134](https://github.com/agentopiahq/agentopia/pull/134) [`aa307c4`](https://github.com/agentopiahq/agentopia/commit/aa307c49e15dff697d20cfac8393b8931f5a00f8) - `agentopia doctor` now reports on auto-update: whether it is on (in your shell and in the office server), whether the office runs in the background or the foreground, the version it runs against the one downloaded and npm's latest, when npm was last asked and what it said (or why it failed), and any downloaded update waiting for busy sessions to finish, with the time it switches anyway.

- [#136](https://github.com/agentopiahq/agentopia/pull/136) [`9ea3872`](https://github.com/agentopiahq/agentopia/commit/9ea387268608f56e1c6d7636d8bc68f85403ec21) - Idle time in the office now includes the cat and the dog: someone may stop to pat one as it wanders by, or go over to play with it: the cat chases a feather on a wand, and the dog plays fetch, running after the ball and bringing it back. You (the human in the office) do too, and then go back to where you were.

- [#125](https://github.com/agentopiahq/agentopia/pull/125) [`745a422`](https://github.com/agentopiahq/agentopia/commit/745a422bbe88fe7cb2d371431df29edcef68da74) - The usage board and the session board come up quickly after the first run: what they have counted is kept in `~/.agentopia/cache`, a file per month, so a restart reads only what your agents wrote since. The first run after the upgrade reads your whole history once, oldest first, keeping each month as it goes, so stopping it partway loses nothing. Meanwhile the boards say how far it has got with a bar drawn in marker, the ledger shows your history so far, and the session board shows sessions as they are read, newest first. Both boards now show the last year: the session board the sessions written in it, the usage board and ledger the usage in it. Older recordings and transcripts are never read, and nothing already counted is deleted. Usage is now counted once per response even when a forked or resumed session copies earlier ones, and a session's cost stays in the history after Claude Code deletes its transcript.

## `0.7.0` - 2026-12-14

### Minor Changes

- [#132](https://github.com/agentopiahq/agentopia/pull/132) [`1273575`](https://github.com/agentopiahq/agentopia/commit/127357511036a86d178bbcec2288da64c496fb12) - A lead and its helpers now talk to each other, face to face. The lead waits for a new helper to walk in, turns to it and says what it was asked to do (the subagent's own task description), pointing it out on its monitor with a pointer, and the helper answers that it is on it. When the helper is done it reports back with how its report starts, the lead thanks it, and only then does it leave. Before, the brief was said to nobody, often after the helper had gone, and the report was never said at all.

### Patch Changes

- [#132](https://github.com/agentopiahq/agentopia/pull/132) [`1273575`](https://github.com/agentopiahq/agentopia/commit/127357511036a86d178bbcec2288da64c496fb12) - A lead's question to you stays up for the whole line when you say yes straight away, instead of vanishing a second later.

- [#131](https://github.com/agentopiahq/agentopia/pull/131) [`b5953c7`](https://github.com/agentopiahq/agentopia/commit/b5953c7a0c17bcdf2bc99ed67e035382a3ce1528) - A session whose turn has ended while its subagents work on in the background no longer looks finished. Its helpers keep working at the desk instead of falling asleep, and its lead stays at the desk, dozing in its chair once things go quiet, instead of wandering off, until the last helper reports back.

## `0.6.0` - 2026-12-05

### Minor Changes

- [#120](https://github.com/agentopiahq/agentopia/pull/120) [`0858644`](https://github.com/agentopiahq/agentopia/commit/0858644efcd6e11ee6208ad544af5bd4a24a8b14) - The sprint board is now the session board: every recorded session, past and live, sits on a sticky note in the column for where it is in its life (working, asking, idle, ended, archived), and moves on its own as sessions work, ask, go quiet and end. Threads you archive in the Claude desktop app get a column of their own. A chart of sessions a day for the last week replaces the made-up burndown.

- [#122](https://github.com/agentopiahq/agentopia/pull/122) [`7fc7dbc`](https://github.com/agentopiahq/agentopia/commit/7fc7dbc43bfd6721a0c1db57225c11dd92c04355) - A long session name now wraps onto two lines over its own monitor, ending in an ellipsis, instead of running across the next desk.

### Patch Changes

- [#124](https://github.com/agentopiahq/agentopia/pull/124) [`ffaa2a7`](https://github.com/agentopiahq/agentopia/commit/ffaa2a7870650f45e6a0a968c091884955479552) - The lettering in the office's pills (a desk's "waiting on you", "needs approval" and "compacting" badges, its helper count, the "live" status pill, and the object popover's buttons and hints) now sits in the middle of the pill instead of low.

- [#123](https://github.com/agentopiahq/agentopia/pull/123) [`a54ae92`](https://github.com/agentopiahq/agentopia/commit/a54ae927c72b2b1b0eba1db07dd0fb4028326317) - A desk no longer says "compacting" for good after its agent compacts between turns. It goes back to waiting on you once the summary is written, and a finished session that compacts stays off the floor.

- [#109](https://github.com/agentopiahq/agentopia/pull/109) [`3602890`](https://github.com/agentopiahq/agentopia/commit/3602890f0e4c89181acdc956175ef8dfb384513b) - The human's speech bubble shows what a prompt says instead of the markup an app wrapped it in, such as a project's message envelope, a coordinator's note, a background task's notice or a system reminder. Messages with no one's words in them, like a CI update or a subagent's report, are named instead.

## `0.5.0` - 2026-12-02

### Minor Changes

- [#114](https://github.com/agentopiahq/agentopia/pull/114) [`070ca6f`](https://github.com/agentopiahq/agentopia/commit/070ca6f59b1fb73b62c524b795bac72a29f86738) - The settings card has a theme. Pick "christmas" and the office is dressed for it: fairy lights flashing along the walls, a wreath in every window and on the door, a tree with presents by the bookshelf, poinsettias for plants, a Christmas sweater on every agent, a sweater for the dog, a Santa hat for the cat, and a sweater and a Santa hat for you. "none" takes it all down again. The choice is remembered. Until you pick one, the season picks it: the office dresses for Christmas all through December and goes back to plain in January, and the reset key beside the themes hands the choice back to the season.

- [#108](https://github.com/agentopiahq/agentopia/pull/108) [`758557a`](https://github.com/agentopiahq/agentopia/commit/758557a8a04f13a72ab32c7d1b2dfc28275a0a3a) - The settings card can put the office's daylight on your own clock: pick "my clock" under the daylight bar and the sky outside keeps your local time, a day a day, under the real moon. "a day an hour" keeps the time-lapse, where the bar still sets the time by hand. The choice is remembered.

- [#116](https://github.com/agentopiahq/agentopia/pull/116) [`47cb6f5`](https://github.com/agentopiahq/agentopia/commit/47cb6f5faeb3e2e75ff1d5ae896a00e467dba55e) - Pet the office cat and dog: click one and it stops to react. Mostly it loves it (a purr, a wag, a nuzzle, a roll over for a belly rub, hearts all round), but now and then it's grumpy about it or couldn't care less.

- [#102](https://github.com/agentopiahq/agentopia/pull/102) [`eecb10e`](https://github.com/agentopiahq/agentopia/commit/eecb10e54d92fe6a443c5d268d061cf161fef6f8) - The agentopia plugin can now be installed from Claude Code itself: `/plugin install agentopia --marketplace agentopiahq/agentopia`. `agentopia start`, `install` and the `agentopia claude` wrapper treat that install as the plugin being in, so they no longer add a second copy, and `agentopia doctor` warns when both are installed.

### Patch Changes

- [#105](https://github.com/agentopiahq/agentopia/pull/105) [`91838e7`](https://github.com/agentopiahq/agentopia/commit/91838e754f517b903aa8d6ddf6e8ffba38ff1a26) - Desks no longer read "Local session (from a project)" or a name like "agentopia-a9". Until a session has a real title, its desk is named after the first thing you asked, and a name you give it with `/rename` wins. A prompt relayed from a desktop project thread is also shown as its words rather than its markup.

- [#107](https://github.com/agentopiahq/agentopia/pull/107) [`6baa3af`](https://github.com/agentopiahq/agentopia/commit/6baa3af29fe2ca4598f09be42bc24cfc92e2be7a) - Old conversations no longer turn up at desks when the Claude desktop app reopens them. Clicking an old thread (or the app reopening threads on its own) resumes it without any work, and each of those used to seat a lead for five minutes; now a session takes a desk only once something happens in it.

- [#112](https://github.com/agentopiahq/agentopia/pull/112) [`3845753`](https://github.com/agentopiahq/agentopia/commit/38457534e0544ea65290952f897d6918232a5e20) - Helpers now leave the office when their subagent finishes, even when the agent never says goodbye. Some subagents (the web fetcher, for one) fire no stop hook, so their helper used to stay at the desk for the rest of the session; agentopia now takes the subagent handing its report back as the end of its work.

## `0.4.0` - 2026-11-19

### Minor Changes

- [#98](https://github.com/agentopiahq/agentopia/pull/98) [`f5c8b57`](https://github.com/agentopiahq/agentopia/commit/f5c8b57b9c270581a7aa49b2b365978f0db21804) - The office links to the website: under its slogan, "agentopia.town ↗", and the links in its bottom-left corner now include the website and its new docs page.

- [#99](https://github.com/agentopiahq/agentopia/pull/99) [`bfe09c2`](https://github.com/agentopiahq/agentopia/commit/bfe09c276c35f7e2e82131890715072db91b6516) - The usage board now gets its model prices from agentopia.town, which passes models.dev's price list through, and goes to models.dev directly when agentopia.town can't be reached, then to the copy it kept and the prices built in, as before. The request names the CLI's version, OS and architecture, and nothing else. `AGENTOPIA_PRICES_URL` points it at another address.

- [#96](https://github.com/agentopiahq/agentopia/pull/96) [`41b2a15`](https://github.com/agentopiahq/agentopia/commit/41b2a15f81e7086ba90851733eb8266a67dbe4d4) - agentopia now updates itself. The office checks npm every few hours, downloads a new release into `~/.agentopia/versions` (checked against npm's integrity hash), and switches over once no session is in the middle of a turn, going back if the new version won't start. Open tabs offer a reload, with a link to what changed. `agentopia update` (or `upgrade`) updates straight away, `--check` only says whether there is a new version, and `AGENTOPIA_AUTO_UPDATE=0` turns the automatic download off.

### Patch Changes

- [#95](https://github.com/agentopiahq/agentopia/pull/95) [`7bfc077`](https://github.com/agentopiahq/agentopia/commit/7bfc077912ee61315012d197d792d16c50e6b27e) - The READMEs now lead Usage with `agentopia start`, and the `@agentopia/cli` README, which had fallen behind, matches the `agentopiahq` one again. The slogan at the top keeps its two lines on npm.

## `0.3.0` - 2026-11-19

### Minor Changes

- [#91](https://github.com/agentopiahq/agentopia/pull/91) [`1796255`](https://github.com/agentopiahq/agentopia/commit/17962551ce9a6adf0de6e7ffb0c97304a6a8af8c) - `agentopia start` is the one command to get going. It offers to install the agentopia plugin into Claude Code if it isn't there yet (`--yes` installs without asking), then serves the office in the background, so it stays open after you close the terminal. `agentopia status` says whether it is running and where, and `agentopia stop` stops it. There is one office at a time: `agentopia watch` and `agentopia claude` open the one already running instead of starting another, and a newer agentopia replaces an older one's office. The office also keeps serving the viewer it started with when agentopia is upgraded underneath it.

## `0.2.0` - 2026-11-19

### Minor Changes

- [#84](https://github.com/agentopiahq/agentopia/pull/84) [`f69cfe6`](https://github.com/agentopiahq/agentopia/commit/f69cfe68d22a3ff5a6f2e3ee5eee9c5eb3be6596) - Add `agentopia install` and `agentopia uninstall`. `install` installs the agentopia plugin into Claude Code (from a local marketplace under `~/.agentopia`), whose hooks then record every session, plain `claude` and the desktop app's included, not only ones started with `agentopia claude`. It keeps itself current when the CLI is upgraded. `agentopia doctor` now says when plain sessions aren't being recorded, and `agentopia watch` points to `install` when the plugin is missing.

- [#80](https://github.com/agentopiahq/agentopia/pull/80) [`ba6a4f7`](https://github.com/agentopiahq/agentopia/commit/ba6a4f7dad11bd0fa36ef21298a62813959356f2) - Speech bubbles have a close mark. Closing one takes that bubble down early; the next thing the avatar says still shows.

- [#82](https://github.com/agentopiahq/agentopia/pull/82) [`eb7b331`](https://github.com/agentopiahq/agentopia/commit/eb7b331cfe0a457c95fac4379d215d88afd801b5) - The office is the floor: clicking a desk no longer offers a way into that one session's replay, and `agentopia help` no longer lists `watch <session>`, `tail` or `sessions`. All three still work.

- [#80](https://github.com/agentopiahq/agentopia/pull/80) [`ba6a4f7`](https://github.com/agentopiahq/agentopia/commit/ba6a4f7dad11bd0fa36ef21298a62813959356f2) - Clicking an object now opens its card right beside it, pointing at it, instead of in the sheet's margin, and only for objects with something to do. A blind's whole-wall controls sit on their own row. The card follows the object as you pan, zoom and turn the office, stays on screen, and closes on Escape or a click anywhere else.

- [#83](https://github.com/agentopiahq/agentopia/pull/83) [`f3bb4c9`](https://github.com/agentopiahq/agentopia/commit/f3bb4c94a143db382780a6647541edb8d9e91ee2) - The office fills the whole window, as on agentopia.town: its paper and grid run to the edges with no darker page round them, and it zooms out no further than the website's office does. It also keeps six people about at all times, as the website's office does, up from four.

- [#77](https://github.com/agentopiahq/agentopia/pull/77) [`d9bfe5c`](https://github.com/agentopiahq/agentopia/commit/d9bfe5c30b750c993859afff1c4048cce00aeced) - Drop the Charcoal, Infrared and Film negative drawing styles. A viewer that had one picked goes back to Cartoon.

- [#79](https://github.com/agentopiahq/agentopia/pull/79) [`41d133c`](https://github.com/agentopiahq/agentopia/commit/41d133cffe9ee77403899935eafb05fa62a202d9) - Turning the office now spins it about whatever is in the middle of the view, so a view zoomed in on one corner stays on that corner as it turns.

## `0.1.0` - 2026-11-18

First npm release: watch your coding agents working in a relaxing office.

**Install** (needs Node 20+ and Claude Code on your `PATH`):

```sh
npm i -g agentopiahq
```

Or skip the install and use `npx agentopiahq` in place of `agentopia` below. `@agentopia/cli` is an alias for the same package (`npx @agentopia/cli watch`).

**Run**

```sh
agentopia claude    # start Claude Code with the office attached; it opens in your browser
agentopia watch     # or keep one office open for every live session
```

Arguments after `agentopia claude` go straight to Claude Code, e.g. `agentopia claude --effort high`. Only sessions started through `agentopia claude` show up in the office. Run `agentopia doctor` to check the hook wiring, and `agentopia help` for every command.
