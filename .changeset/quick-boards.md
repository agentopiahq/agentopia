---
'agentopiahq': minor
---

The usage board and the session board come up quickly after the first run: what they have counted is kept in `~/.agentopia/cache`, a file per month, so a restart reads only what your agents wrote since. The first run after the upgrade reads your whole history once, oldest first, keeping each month as it goes, so stopping it partway loses nothing. Meanwhile the boards say how far it has got with a bar drawn in marker, the ledger shows your history so far, and the session board shows sessions as they are read, newest first. The session board now shows the sessions written in the last three months, and never reads older recordings. Usage is now counted once per response even when a forked or resumed session copies earlier ones, and a session's cost stays in the history after Claude Code deletes its transcript.
