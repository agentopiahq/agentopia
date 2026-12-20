---
'agentopiahq': minor
---

Codex support has been added in preparation, but it is not enabled yet: the CLI leaves Codex out of every command for now, and it will be switched on in a later release. What is in place:

- A Codex plugin whose hooks cover all 14 Codex events (session start and end, prompts, tool calls before and after, permission requests, compaction, subagents, stop, interrupt and model requests), recording every Codex session, the ChatGPT app's included. `agentopia install` will add it, `agentopia start` will offer it, `agentopia uninstall` will remove it, and `agentopia codex` will record a single run.
- Codex leads and helpers drawn in the office with their own look, a cloud for a head on Claude's body, staged by Codex's own choreography.
- The usage board counting Codex's tokens at OpenAI's prices, including its long-context rates, and the desks' monitors filling with each Codex thread's context, both read from Codex's own session files.
- `agentopia doctor` checking the Codex install and saying when Codex is still waiting for you to trust its hooks in `/hooks`, which Codex needs before it runs them.
