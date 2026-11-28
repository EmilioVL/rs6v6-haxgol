# Agent outbox → bodocle

Append-only. This project's Claude sessions add one entry at the END for every report to the bodocle
orchestrator (format in CLAUDE.md, "Agent protocol"). Nothing else goes in this file: a server timer diffs it
and wakes bodocle with every new entry. Never edit or remove earlier entries.
