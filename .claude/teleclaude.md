---
commands:
  hours:
    description: When the developer is around
    response: Usually within the hour, while working on teleclaude.
  spawnw:
    description: Spawn a session, step by step (prototype)
    access: owner
    handler: { type: code, dir: .teleclaude/spawnw, run: main.mjs }
---

<!--
Example teleclaude project file (see the README, "The project file"). The commands above join
the bot's Telegram menu while a session from this project is attached. When a session delegates
a bot's messages, the text below is added to the helpers' instructions for every bot used from
this project. Copy it to your own project's .claude/teleclaude.md and adapt it; the helpers can
only reply, read bot info and pass messages on to the main session.
-->

- Greetings and pings: answer briefly.
- When people ask when the developer will be available: say that the developer is busy working
  on teleclaude and usually answers within the hour.
- Anything about code, pull requests, CI, releases or decisions: pass it on to the main session.
