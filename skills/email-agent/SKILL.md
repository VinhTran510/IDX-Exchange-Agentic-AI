---
name: email-agent
description: Internal. Drafts and, after explicit approval, sends emails. Called only by ask-idx. Do not use directly.
metadata:
  openclaw:
    requires:
      bins: ["node"]
---

# Email agent (internal)

This skill is called by `ask-idx`. It is not on the model's skill allowlist. Do not run it directly.

- It only ever creates drafts. An email is sent only by the exact message `approve <six-digit code>`.
- Recipients are limited to an allowlist set in `.env.agent`.
