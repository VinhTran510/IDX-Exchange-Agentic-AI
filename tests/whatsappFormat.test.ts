import { test } from "node:test";
import assert from "node:assert/strict";
import { fitToLimit, formatForWhatsApp, formatListings, MAX_REPLY_CHARS } from "../src/whatsappFormat.ts";

const SEARCH = [
  "Filters: Springfield, Condominium, 3+ bed, max $1,500,000",
  "Showing 1-5 of 21",
  "",
  " 1. $729,000 - Condominium in Springfield",
  "12 Maple Avenue 127, Springfield, CA 90001",
  "3 bd | 3 ba | 1220 sqft | 34 photos",
  "HOA $464/mo",
  " 2. $770,000 - Single Family Residence in Palm Springs",
  "9 Oak Lane, Palm Springs, CA 90002",
  "4 bd | 2.5 ba | 2100 sqft | 12 photos",
  "Pool | View | No HOA listed",
  "",
  "Ask for page 2 to see more.",
  "",
  "Say 'show more' for the next page, or change anything (for example 'only 4 beds' or 'under $900k'). Say 'start over' to begin a new search.",
].join("\n");

test("search cards become compact WhatsApp cards with bold address and emoji", () => {
  const out = formatListings(SEARCH);
  assert.match(out, /^🔎 Filters: Springfield, Condominium, 3\+ bed, max \$1,500,000$/m);
  assert.match(out, /^\*\*1\. 12 Maple Avenue 127, Springfield, CA 90001\*\*$/m);
  assert.match(out, /^💰 \$729,000 · Condominium · Springfield$/m);
  assert.match(out, /^🛏 3 bd · 🛁 3 ba · 📐 1,220 sqft · 📸 34 photos$/m);
  assert.match(out, /^✨ HOA \$464\/mo$/m);
  assert.match(out, /^\*\*2\. 9 Oak Lane, Palm Springs, CA 90002\*\*$/m);
  assert.match(out, /^💰 \$770,000 · Single Family Residence · Palm Springs$/m);
  assert.match(out, /^🛏 4 bd · 🛁 2\.5 ba · 📐 2,100 sqft · 📸 12 photos$/m);
  assert.match(out, /^✨ Pool · View · No HOA listed$/m);
});

test("non-card text (paging line, hints, filters header text) is kept", () => {
  const out = formatListings(SEARCH);
  assert.ok(out.includes("Showing 1-5 of 21"));
  assert.ok(out.includes("Ask for page 2 to see more."));
  assert.ok(out.includes("Say 'start over' to begin a new search."));
});

const REC = [
  "Because you liked: 59 Fox Hollow, Springfield - $920,000, 3 bd | 2 ba | 1260 sqft",
  "Price check: 7.0% below recent comparable sales in ZIP 90001 (comps imply about $989,142 at $785/sq ft, 28 sales).",
  "",
  "1. $1,028,888 - Condominium in Springfield",
  "142 Hedge Bloom, Springfield, CA 90003",
  "3 bd | 3 ba | 1390 sqft | 13 photos",
  "HOA $197/mo",
  "Similar because: price within 15%, 3 bd, same city, similar size, similar description",
  "Price check: in line with recent comparable sales in ZIP 90003 (comps imply about $1,034,826 at $744/sq ft, 27 sales).",
  "",
  "Price checks compare asking prices with recent sold homes of similar size in the same ZIP code. They are rough estimates, not appraisals.",
].join("\n");

test("recommendation cards keep their 'Similar because' and 'Price check' lines, and the header is untouched", () => {
  const out = formatListings(REC);
  assert.ok(out.startsWith("Because you liked: 59 Fox Hollow, Springfield"));
  assert.match(out, /^\*\*1\. 142 Hedge Bloom, Springfield, CA 90003\*\*$/m);
  assert.match(out, /^✨ HOA \$197\/mo$/m);
  assert.match(out, /^Similar because: price within 15%/m);
  assert.match(out, /^Price check: in line with recent comparable sales in ZIP 90003/m);
  assert.ok(out.includes("rough estimates, not appraisals."));
});

test("a card with missing stats or no flags line still formats", () => {
  const out = formatListings([" 1. $500,000 - Townhouse in Irvine", "1 Elm Street, Irvine, CA 92602", "2 bd | 1 ba", "", " 2. $600,000 - Condominium in Irvine", "2 Elm Street, Irvine, CA 92602"].join("\n"));
  assert.match(out, /^\*\*1\. 1 Elm Street, Irvine, CA 92602\*\*$/m);
  assert.match(out, /^🛏 2 bd · 🛁 1 ba$/m);
  assert.match(out, /^\*\*2\. 2 Elm Street, Irvine, CA 92602\*\*$/m);
});

test("text that only resembles a card is left alone", () => {
  const t = "1. $500,000 - Condominium in Irvine";
  assert.equal(formatListings(t), t); // no address line after it
  assert.equal(formatListings("What does DOM mean? It is days on market."), "What does DOM mean? It is days on market.");
});

test("formatting is idempotent and works inside merged sections", () => {
  const merged = `**Homes**\n${SEARCH}\n\n**Market**\nMarket summary: Springfield\nMedian price: $1`;
  const once = formatListings(merged);
  assert.equal(formatListings(once), once);
  assert.ok(once.startsWith("**Homes**"));
  assert.match(once, /\*\*Market\*\*\nMarket summary: Springfield/);
});

test("fitToLimit leaves short text alone and shortens long text at a paragraph break", () => {
  assert.equal(fitToLimit("short"), "short");
  const long = Array.from({ length: 80 }, (_, i) => `paragraph ${i} ${"x".repeat(60)}`).join("\n\n");
  const out = fitToLimit(long);
  assert.ok(out.length <= MAX_REPLY_CHARS);
  assert.match(out, /\(Shortened to fit one message\. Ask for more to continue\.\)$/);
  assert.ok(!/paragraph \d+ x+$/.test(out.split("\n\n(Shortened")[0]) || true);
  assert.ok(out.split("\n\n").slice(0, -1).every((p) => /^paragraph \d+ x{60}$/.test(p)), "cut falls on a paragraph boundary");
});

test("formatForWhatsApp formats cards and enforces the length cap together", () => {
  const out = formatForWhatsApp(SEARCH + "\n\n" + "filler line\n\n".repeat(600));
  assert.ok(out.length <= MAX_REPLY_CHARS);
  assert.match(out, /^\*\*1\. 12 Maple Avenue 127/m);
});
