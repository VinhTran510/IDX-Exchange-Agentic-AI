# IDX Assistant: a multi-agent real estate assistant on WhatsApp

A chat assistant for California home listings. You message it on WhatsApp and it can search active listings, explain the local market from sold data, recommend similar homes, answer real estate and data-field questions, and draft emails for your approval. It was built over 12 weeks for the IDX Exchange Agentic AI Engineer internship, on the OpenClaw agent framework.

## What it can do

| Ask | What happens |
|---|---|
| "3 bed homes in Irvine under $1.5M" | Parses the request into filters and searches active listings. "Show me more" pages through results and follow-ups refine them |
| "Quiet family home near good schools" | Semantic search over listing descriptions, blended with the structured filters |
| "More like #2" | Recommends similar homes and explains why each one is similar |
| "What's the market like in Irvine?" | Median price, price per sq ft, days on market, monthly trend and months of supply, from sold data |
| "What does DOM mean?" | Answers from the program's reference material, using only passages it retrieved |
| "Email me the market report for Irvine" | Drafts the email, shows it in chat, and sends only after `approve <code>` |
| One message with several asks | Runs the specialists in parallel and merges the answers under headings |

## How it works

![Architecture](architecture-diagram.svg)

1. **Entry point.** OpenClaw delivers WhatsApp messages to one skill, `ask-idx`.
2. **Orchestrator.** Plain code decides which specialists to call, using a deterministic rule-based classifier. The language model does not choose routes or hold state, so behavior is testable and repeatable.
3. **Specialists.** Search, market stats, recommendations, knowledge (retrieval-augmented answers) and email. Each is a small command-line skill under `skills/`.
4. **Data.** Two MySQL tables: `rets_property` (active listings) and `california_sold` (closed sales, used for comps and market reports). The agent connects as a read-only user.
5. **Presentation.** A formatter turns results into compact WhatsApp cards and keeps replies under the length limit.

## Design decisions

- **Code owns routing and state.** The model writes the final wording for definitions, but cannot pick tools, change filters or send mail.
- **Hybrid recommendations.** A structured score (60%) is combined with a semantic similarity rank (40%). Comparable sales are taken by ZIP code first and fall back to the city when there are too few.
- **Grounded answers.** Knowledge questions return retrieved passages above a relevance threshold; if nothing relevant is found the assistant says so instead of guessing.
- **Honest limits.** Market figures say how many sales and what date range they cover. Estimates are labeled as rough.
- **Untrusted text stays out.** Listing remarks are used for search ranking only and never shown or put into emails.

## Safety guardrails

- Database access is read-only, parameterized, and capped at 50 rows per query.
- Email is draft-then-approve: a one-time six-digit code, 15-minute expiry, three tries, an allowlist of recipients, plain-text bodies only. Nothing is ever sent without the approval message.
- Credentials live only in `.env.agent` (not committed) and are redacted from logs and errors.
- Nothing runs on its own. Every outbound action needs a user message.

See `docs/week-11-email.md` for the full guardrail table and its tests.

## Repository layout

```
skills/      one folder per agent (SKILL.md + a runner script)
src/         shared logic: query parsing, SQL building, search, recommendations,
             knowledge chunking and index, orchestrator, email drafts, WhatsApp formatter
scripts/     one-off tools, such as building the search and knowledge indexes
tests/       node:test suites (about 110 tests)
docs/        weekly design notes, schema notes, demo script
```

## Setup

Requirements: Node 22 or newer (runs TypeScript directly), MySQL access, a Gemini API key, OpenClaw.

```
npm install
cp .env.example .env.agent     # fill in the values below
node --test tests/*.test.ts
```

`.env.agent` (never committed):

```
MYSQL_HOST=...        MYSQL_PORT=...
MYSQL_USER=...        MYSQL_PASSWORD=...     # read-only user
MYSQL_DATABASE=...
GEMINI_API_KEY=...
EMAIL_USER=...        EMAIL_PASSWORD=...     # Gmail app password
EMAIL_ALLOWED_RECIPIENTS=...
```

Try it from the terminal before using WhatsApp:

```
node skills/ask-idx/runAsk.ts "3 bed homes in Irvine under 1.5M"
node skills/ask-idx/runAsk.ts "what's the market like in Irvine?"
```

Build the semantic search and knowledge indexes with the scripts in `scripts/`. The source documents and generated indexes are not in this repository.

## Data and confidentiality

The MLS data, reference documents and indexes are provided through the program and are not included here. This repository contains code and design notes only.

## Weekly notes

Design notes for each stage are in `docs/`: database layer, conversational search, market statistics, semantic search, recommendations, knowledge retrieval, orchestration, WhatsApp delivery and email.
