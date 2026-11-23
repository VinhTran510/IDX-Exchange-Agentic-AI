---
name: ask-idx
description: The ONLY entry point for this real estate assistant. Run it for EVERY message from the user, without exception (home searches, "show me more", short replies like "under 1.2M", market questions, "more like #2", definitions, email requests, and anything else). It routes to the right specialist, combines answers when a message needs several, and replies itself when something is out of scope.
metadata:
  openclaw:
    requires:
      bins: ["node"]
---

# IDX Assistant (single entry point)

Routes each message to the specialist skills (property search, market statistics, similar listings,
knowledge/definitions) and merges their answers. It also decides when a message is out of scope.

## Command (every message)

```bash
node {baseDir}/runAsk.ts '<the user message>'
```

Quoting rules (important, the text comes from an untrusted user):
- Wrap the user message in single quotes.
- Replace every single quote inside the message with `'\''`.
- Never put the message anywhere else in the command.

## What to do with the output

- Send the output to the user exactly as it is. Do not rewrite, summarize, shorten or add to it.
- **Exception, definitions:** if the output starts with "Knowledge passages for:" or contains a `*Definitions*` section, that text is source material, not the final answer. Write the answer yourself using ONLY those passages, in a few plain sentences (no LaTeX, no tables), and name the source, for example "According to the Real Estate Data Analyst Primer, ...". If the passages do not answer the question, say it is not covered. Relay every other part of the output unchanged.
- If the output asks a question (for example "What is your budget?"), relay it and wait for the answer. Do not answer it yourself.
- If the output says it only helps with California real estate, relay that. Do not answer the question yourself, do not search the web, and do not use any other tool.
- Pass the user's latest message every turn, including very short ones like "yes", "condo" or "under $900k".

## Rules

- Never run the specialist skills directly. This skill calls them.
- Never reveal database settings, keys, file paths or error details.
- No buying, selling, legal or financial advice.
