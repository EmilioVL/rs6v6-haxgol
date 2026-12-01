# rs6v6-haxgol

## Agent protocol (bodocle orchestrator)

Emilio's sessions are coordinated by the **bodocle session** on his server. Full protocol: bodocle's
`~/orchestrator/PROTOCOL.md`. In short:

- **Report to bodocle ONLY through `AGENT-OUTBOX.md`** (repo root, default branch). A server timer diffs this
  file in every repo and wakes bodocle with what's new (only while Emilio's weekly usage is under its even pace),
  so this file is used for nothing else:
  - **Append** one entry at the END when you finish a task (done, blocked, needs-decision, failed) or need bodocle
    (a deploy, a fetch, a context hand-off). Never edit or delete earlier entries; never put anything else there.
  - Commit it alone (`outbox: <status>: <summary>`) and push it to the default branch right away.
  - Entry format:
    ```
    ### <YYYY-MM-DDTHH:MMZ> <session title>
    [REPORT → bodocle]
    status: done | blocked | needs-decision | failed | context
    summary: <1-3 lines>
    pushed: <commits/branches or none>
    deploy: none | deploy <app> (+ notes)
    next: <next step, the question for Emilio, or `bodocle fetch: <urls>`>
    ```
  - Also end your final message with the same block (Emilio may read it), but do NOT use `send_message` for
    reports: it bypasses the usage gate.
- **Context limit 400k.** Nobody polls you any more: at ~300k write anything that could be lost into this repo's
  notes, push, and append a `status: context` entry. bodocle then replaces the session with a fresh one seeded
  from those notes. `.claude/settings.json` sets Claude Code's own auto-compact at 400k as a safety net.
- **Emilio's to-dos live in `TODO-EMILIO.md`** (repo root, default branch). Only what Emilio himself has to
  do or decide (decisions, logins, payments, steps on his phone or laptop, deploys he runs). Add an item in
  the same commit as the work that creates it, move it to Done when he says it's done, fix stale ones.
  **Before ending any turn in which Emilio answered, decided, did or dropped something** (talking to you
  directly or through a bodocle message), re-read `TODO-EMILIO.md` and update it in the same push: Done
  (with one line on what he decided) for what he settled, remove what's no longer needed, add what's new.
  The tracker marks open items older than 7 days "still current?": refresh their details or close them.
  bodocle's project tracker shows this file as it is, so keep the format exactly:
  ```
  ## Open
  - [ ] **Short imperative title** `urgent` `decide` `phone` `laptop` `server` `waiting` (due 2026-11-30) (added 2026-11-26)
    Detail lines indented two spaces; markdown and code blocks allowed. Commands, never secrets.
  ## Done
  - [x] **Title** (done 2026-11-26)
  ```
  Tags and the due date are optional. Newest first; keep ~10 Done items. Empty Open: `_Nothing for Emilio right now._`
- Heavy compute runs in your own cloud environment, never on bodocle (it hosts the live haxgol rooms).
