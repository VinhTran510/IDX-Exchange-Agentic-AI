# Week 9: Multi-Agent Orchestration

A single entry point (`ask-idx`) that classifies every incoming message, routes it to the right
specialist skill, runs several specialists in parallel when one message needs more than one, and merges
their answers.

## Agents behind the coordinator

| Agent | Skill it calls | Handles |
| --- | --- | --- |
| search | `property-search` | finding homes, refining, paging ("show me more"), "start over" |
| market | `market-stats` | trends, medians, "what did homes sell for", good-time-to-buy questions |
| recommend | `similar-listings` | "more like #2", "similar to <address>" |
| knowledge | `rag-answer` | definitions and data-dictionary questions |
| email | stub | recognized, then declined (full email workflow is Week 11) |

## Why a code-level coordinator

Before this week the WhatsApp agent saw five separate skills and chose among them on its own. That is
non-deterministic and cannot be tested: off-topic questions got general answers, and routing depended on how
the model felt about a skill description. The coordinator moves the routing decision into code:

- The classifier is a pure function (`classify(message, context) -> agents`), so the routing table is a unit test.
- Only `ask-idx` is visible to the model. The specialist skills keep their existing, already-tested command lines.
- Out-of-scope messages are answered by the coordinator itself with a short help text; no specialist is called.

## Classification rules

Rules in code, reusing words and patterns the earlier weeks already depend on:

- **recommend**: "more like", "similar to", "like #N".
- **knowledge**: "what does X mean", "what is a/an X", "define", "difference between", column and field questions, exact identifiers such as `L_Keyword2`, and glossary terms when asked about.
- **market**: explicit market words (market, trend, rising/falling prices, sold for, supply), plus metric words (median, average, days on market) only when a place is named.
- **search**: strong verbs plus a housing noun ("find homes", "looking for a condo"), paging and reset phrases, and weaker signals (bed counts, price limits) only when nothing else matched. Short replies like "under 1.2M" or "condo" count as search only while a search is in progress.
- **mixed**: more than one of the above. Example: "Find me affordable homes in Pasadena and tell me whether prices are rising" runs search and market in parallel.

Precedence decisions that came out of testing:

- A definition question wins over a bare metric word ("what is a list-to-close ratio" is not a market question), unless a place is named ("what is the average DOM in Irvine" is market).
- Constraints like "3 bedroom" or "under $1M" only make a message a search when it is not also asking for market numbers ("what did 3 bedroom homes sell for" is market).
- "more like #2" is recommend, never paging.

## Orchestration

- **Single intent**: one specialist runs and its answer is returned unchanged.
- **Mixed intent**: specialists run in parallel (`Promise.allSettled`) and are merged under labelled sections (`*Homes*`, `*Market*`, ...). Every specialist receives the user's whole message.
- **Failure isolation**: if one specialist fails, the user still gets the others, and the failed section says it is unavailable. Error details are never shown.
- **Definitions**: the knowledge skill returns source passages; the agent writes a short plain-text answer from them and cites the source.

## Safety

- Messages are passed to specialist scripts as a single argument and never through a shell.
- Leading dashes are stripped, so a message can never be interpreted as a flag such as `--sold`; the only flag the coordinator ever sends is `--more`, and only for genuine paging phrases.
- The message length is capped.
- Each routing decision is appended to a local, gitignored log (time, agents, rules fired, message) so routing can be audited.

## Testing

A table-driven suite covers about 50 example messages across all five agents, mixed intent, out-of-scope
messages, and active-search follow-ups, plus tests for parallel execution (both agents must be running before
either finishes), merging, failure isolation, the email stub, and argument safety.

Bugs found by running it against real conversations, each now a regression test:

- "Can you show me more" matched no rule, because paging only matched a message that started with "show me more". The paging rule and the `--more` flag mapping now share one pattern.
- An off-topic message that named a city ("best pizza in Irvine") was treated as a follow-up while a search was in progress. A bare city now counts as a follow-up only when it is nearly the whole message.
- Definition output was supposed to be relayed verbatim even though it is source material. The skill now tells the agent to write the answer from the passages.
- Place detection depended on an optional city list that does not exist; a capitalized name after "in" is now accepted as a place.

## Known limitations

- **Rule-based classification** misses unusual phrasing. The fix process is: add the failing message to the test table, then add or adjust a rule. A model-based fallback for messages no rule matches is a possible later addition.
- **Email is a stub.** The router recognizes email requests and declines; drafting and approval guardrails are Week 11.
- **The agent can still ignore the skill.** `ask-idx` is the only visible skill, which makes the model's path through it reliable, but a model can still answer from its own knowledge. Scoping the assistant at the agent level (dedicated agent, tool restrictions) is a separate setting and is not done here.
- **Shared conversation state.** All chats share one search session, so preferences from a previous search carry over until "start over", and one sender can affect another.
- **Mixed queries send the whole message to each specialist.** The search half may ask a follow-up question (for example a budget) while the market half answers immediately.
