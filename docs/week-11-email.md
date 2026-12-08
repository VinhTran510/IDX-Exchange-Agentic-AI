# Week 11: Email agent and safety guardrails

The assistant can draft two kinds of email: a **market report** for a city and a **summary of the listings from your last search**. It never sends on its own. Every email goes through draft, preview, approval.

## Flow

1. User: "Email me the market report for Irvine."
2. The router sends this to the email agent (never combined with other agents).
3. The agent builds the email from existing skills (market stats, or the last search results) and saves a **draft**.
4. The chat shows the full draft plus a one-time six-digit code.
5. Only the exact message `approve <code>` sends it. `cancel email` discards it.

## Guardrails (each has a test in `tests/emailGuardrails.test.ts`)

| Rule | How it is enforced |
|---|---|
| Never send without explicit approval | The only call to the mail transport is inside `approveDraft`; a test checks `emailAgent.ts` has no direct send |
| Approval is unambiguous | Whole message must match `approve NNNNNN`; "yes", "send it", or extra text never send |
| Code is one-time, expires, and is rate-limited | Lock file on first use, 15-minute expiry, 3 wrong tries discards the draft |
| Code not stored in plain text | Only a salted SHA-256 hash is saved |
| Newest draft wins | Creating a draft cancels the previous one, so old codes are dead |
| Recipient allowlist | Only addresses in `EMAIL_ALLOWED_RECIPIENTS` (default: the sender); any other named address blocks the draft |
| No header injection | Subject with line breaks is rejected; body is plain text only |
| Secrets stay out of logs | Credentials only in `.env.agent`; audit log holds event, draft id, kind only; errors never printed |
| No bulk export of MLS data | Listing emails use at most 20 ids, queries are `LIMIT 50`, ids are bound parameters |
| No autonomous action | Nothing is scheduled or triggered without a user message |

## Honest limits

- The chat model sits between the user and the skill. The code gate is strong (it needs the code from the preview), but a model could in principle be misled into showing text; the code is the control, not the model's judgment.
- Gmail app passwords grant send access; keep `.env.agent` private and revoke the password after the program.
- Email content is built from market stats and listing fields only; listing remarks are never included.

## Setup

See the commands in the Week 11 hand-off. Variables (in `.env.agent`, never committed): `EMAIL_USER`, `EMAIL_PASSWORD`, optional `EMAIL_ALLOWED_RECIPIENTS`.
