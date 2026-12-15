---
'agentopiahq': minor
---

The usage board and the session board come up quickly after the first run: what they have counted is kept in `~/.agentopia/cache`, a file per month, so a restart reads only what your agents wrote since. The first run after the upgrade reads your whole history once, oldest first, keeping each month as it goes, so stopping it partway loses nothing. Meanwhile the boards say how far it has got with a bar drawn in marker, the ledger shows your history so far, and the session board shows sessions as they are read, newest first. Both boards now show the last year: the session board the sessions written in it, the usage board and ledger the usage in it. Older recordings and transcripts are never read, and nothing already counted is deleted. Usage is now counted once per response even when a forked or resumed session copies earlier ones, and a session's cost stays in the history after Claude Code deletes its transcript.
