# Week 10: WhatsApp Communication Layer

The orchestrator from Week 9 is the assistant's only entry point, and WhatsApp is its conversational
interface: users search for homes, ask market questions and get recommendations in one chat, with replies
formatted for a phone screen.

## Architecture

```
WhatsApp -> OpenClaw WhatsApp channel -> ask-idx skill -> classify -> specialist skill(s)
         -> rets_property / california_sold / knowledge index -> WhatsApp formatter -> reply
```

## What the channel already provides

- **Typing indicator**: OpenClaw sends a "composing" presence update while the agent is working, so there is nothing to build for this requirement.
- **Message splitting**: the channel splits long replies at its text limit (4,000 characters by default).
- **Access control**: `dmPolicy: allowlist` means only the configured number can talk to the assistant; everyone else is ignored.

## What was built this week

### WhatsApp formatter (`src/whatsappFormat.ts`)

Listing cards printed by the search and recommendation skills are turned into compact, scannable cards:

```
**1. <address>**
💰 $729,000 · Condominium · <city>
🛏 3 bd · 🛁 3 ba · 📐 1,220 sqft · 📸 34 photos
✨ HOA $464/mo
```

- It is a presentation layer on top of the existing skills, so the skills, their tests and their terminal output are unchanged.
- Text that does not look like a card passes through untouched, so formatting can never drop information.
- It is idempotent: formatting already-formatted text changes nothing.
- Recommendation cards keep their "Similar because" and "Price check" lines.
- A reply is capped at 3,800 characters (under the channel's split limit) and cut at a paragraph break with a note, so one answer is one message.

### Bold on WhatsApp

OpenClaw converts Markdown to WhatsApp formatting before sending. The merged-answer headings (`**Homes**`, `**Market**`) and card titles therefore use Markdown `**bold**` instead of WhatsApp's single asterisks, which would be converted to italics.

### Error handling

- A failing specialist in a mixed query produces a short "unavailable" section; the other answers are still delivered.
- The entry point has a last-resort guard: any unexpected error prints "Sorry, I hit an issue. Please try again." and never a stack trace or internal detail.

## Testing

- Unit tests for the formatter use invented addresses in the exact layout of the real cards: search cards, recommendation cards, missing stats, no flags line, near-miss text, idempotency, merged sections and the length cap.
- Updated orchestrator tests cover the new heading format.
- Manual end-to-end checks over WhatsApp: a new search with formatted cards, paging ("show me more"), "more like #N" with price checks, a definition question, a mixed search and market question, an email request (stub), and an out-of-scope question.

## Known limitations

- **Self-chat setup.** The assistant currently runs on the developer's own WhatsApp account in self-chat mode, so the user's messages and the assistant's replies appear on the same side of the chat and carry an OpenClaw prefix. A dedicated second number would give a normal two-sided conversation (OpenClaw documents this as the recommended setup); it was not available.
- **One shared conversation state.** Search preferences are stored per installation, not per sender, so they carry across chats until "start over". Per-sender state needs the sender's identity passed to the skill.
- **Days on market is not shown on listing cards** (the handbook's example includes it); the active-listing query does not select that column.
- **Formatting is text-level.** If the card layout printed by the search skill changes, the formatter has to change with it; unmatched text degrades to the plain layout.
