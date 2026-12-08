import { test } from "node:test";
import assert from "node:assert/strict";
import { classify, cliArgs, HELP_TEXT, orchestrate, type AgentName, type AgentRunner } from "../src/orchestrator.ts";

const cities = ["irvine", "pasadena", "san diego", "palm desert"];
const idle = { activeSearch: false, cities };
const active = { activeSearch: true, cities };

type Row = [message: string, expected: AgentName[], ctx?: typeof idle];

const TABLE: Row[] = [
  // ---- search
  ["3 bed condos in Palm Desert under 1.5M with a pool", ["search"]],
  ["Find me homes in Pasadena", ["search"]],
  ["I'm looking for a townhome in Irvine", ["search"]],
  ["Show me 4 bedroom houses in San Diego under $1.2M", ["search"]],
  ["show me more", ["search"]],
  ["next page", ["search"]],
  ["Can you show me more", ["search"]],
  ["could you please show me more?", ["search"]],
  ["show me more results please", ["search"]],
  ["more", ["search"]],
  ["next", ["search"]],
  ["load more results", ["search"]],
  ["show me more homes in Irvine", ["search"]],
  ["can you show me more like #2", ["recommend"]],
  ["start over", ["search"]],
  ["any condos in Irvine with a view", ["search"]],
  // ---- search follow-ups (only inside an active search)
  ["under 1.2M", ["search"], active],
  ["condo", ["search"], active],
  ["no preference", ["search"], active],
  ["Irvine", ["search"], active],
  ["only 4 beds", ["search"], active],
  // ---- market
  ["What's the market like in Irvine?", ["market"]],
  ["Are prices rising in Pasadena?", ["market"]],
  ["What did homes sell for in Irvine?", ["market"]],
  ["What did 3 bedroom homes sell for in Irvine?", ["market"]],
  ["Is now a good time to buy in San Diego?", ["market"]],
  ["median price in Pasadena", ["market"]],
  ["What is the average days on market in Irvine?", ["market"]],
  ["Show me the market for homes in Irvine", ["market"]],
  // ---- recommend
  ["more like #2", ["recommend"]],
  ["more like 380 Dearborn Street", ["recommend"]],
  ["show me homes similar to number 3", ["recommend"]],
  ["Find homes like #1", ["recommend"]],
  // ---- knowledge
  ["What does DOM mean?", ["knowledge"]],
  ["What is a list-to-close ratio?", ["knowledge"]],
  ["What columns are in california_sold?", ["knowledge"]],
  ["What does L_Keyword2 mean?", ["knowledge"]],
  ["What is CDOM?", ["knowledge"]],
  ["Explain escrow", ["knowledge"]],
  ["what's the difference between list price and close price", ["knowledge"]],
  ["What is an appraisal?", ["knowledge"]],
  // ---- mixed intent
  ["Find me affordable homes in Pasadena and tell me whether prices are rising", ["search", "market"]],
  ["Find me condos in Irvine and what's the market like there?", ["search", "market"]],
  ["What does DOM mean and what is the average DOM in Irvine?", ["market", "knowledge"]],
  ["more like #2 and are prices rising in Pasadena", ["recommend", "market"]],
  // ---- email (stub) and out of scope
  ["Email me these listings", ["email"]],
  ["Draft an email about the Irvine market", ["email"]],
  ["What is the best pizza in Irvine?", []],
  ["What is the best pizza in Irvine?", [], active],
  ["Tell me a joke", []],
  ["hello", []],
  ["", []],
];

for (const [message, expected, ctx] of TABLE) {
  test(`routes ${JSON.stringify(message)}${ctx?.activeSearch ? " (active search)" : ""} -> [${expected.join(", ")}]`, () => {
    const got = classify(message, ctx ?? idle);
    assert.deepEqual([...got.agents].sort(), [...expected].sort(), `rules fired: ${got.reasons.join(" | ")}`);
  });
}

test("without a city list, a capitalized place after 'in' still counts as a place", () => {
  const noCities = { activeSearch: false, cities: [] as string[] };
  assert.deepEqual(classify("median price in Pasadena", noCities).agents, ["market"]);
  assert.deepEqual(classify("What is the average DOM in Irvine?", noCities).agents, ["market"]);
  assert.deepEqual(classify("What does DOM mean?", noCities).agents, ["knowledge"]);
  assert.deepEqual(classify("What is a median?", noCities).agents, ["knowledge"]);
  assert.deepEqual(classify("What is a median in Real Estate?", noCities).agents, ["knowledge"]);
});

test("a short reply is not treated as a search when no search is in progress", () => {
  assert.deepEqual(classify("under 1.2M", idle).agents, ["search"]); // price constraint on its own is still a search
  assert.deepEqual(classify("condo", idle).agents, []);
  assert.deepEqual(classify("Irvine", idle).agents, []);
});

// ---- orchestrate -----------------------------------------------------------------------------------------------

function fakeRunner(overrides: Partial<Record<string, string | Error>> = {}) {
  const calls: { agent: string; message: string }[] = [];
  const run: AgentRunner = async (agent, message) => {
    calls.push({ agent, message });
    const o = overrides[agent];
    if (o instanceof Error) throw o;
    return o ?? `${agent} output`;
  };
  return { run, calls };
}

test("single-intent messages call exactly one agent and return its text unchanged", async () => {
  const { run, calls } = fakeRunner({ market: "Market summary: Irvine" });
  const r = await orchestrate("What's the market like in Irvine?", idle, run);
  assert.equal(r.text, "Market summary: Irvine");
  assert.deepEqual(calls.map((c) => c.agent), ["market"]);
});

test("mixed intent runs both agents in parallel and merges them under labelled sections", async () => {
  const started: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((res) => (release = res));
  const run: AgentRunner = async (agent) => {
    started.push(agent);
    if (started.length === 2) release(); // both must have started before either can finish
    await gate;
    return `${agent} output`;
  };
  const r = await orchestrate("Find me affordable homes in Pasadena and tell me whether prices are rising", idle, run);
  assert.deepEqual(started.sort(), ["market", "search"]);
  assert.equal(r.text, "**Homes**\nsearch output\n\n**Market**\nmarket output");
  assert.deepEqual(r.agents, ["search", "market"]);
});

test("every agent in a mixed query receives the user's whole message", async () => {
  const { run, calls } = fakeRunner();
  const msg = "Find me condos in Irvine and what's the market like there?";
  await orchestrate(msg, idle, run);
  assert.ok(calls.every((c) => c.message === msg));
});

test("one failing agent never loses the other's answer", async () => {
  const { run } = fakeRunner({ market: new Error("db down"), search: "Filters: Pasadena" });
  const r = await orchestrate("Find me homes in Pasadena and are prices rising?", idle, run);
  assert.match(r.text, /\*\*Homes\*\*\nFilters: Pasadena/);
  assert.match(r.text, /\*\*Market\*\*\nMarket statistics are unavailable right now\./);
  assert.ok(!/db down/.test(r.text), "error details are never shown to the user");
});

test("a single failing agent returns a short unavailable message, not an error", async () => {
  const { run } = fakeRunner({ knowledge: new Error("secret key invalid") });
  const r = await orchestrate("What does DOM mean?", idle, run);
  assert.equal(r.text, "Definitions are unavailable right now.");
});

test("out-of-scope messages get the help text and call no agent", async () => {
  const { run, calls } = fakeRunner();
  const r = await orchestrate("What is the best pizza in Irvine?", idle, run);
  assert.equal(r.text, HELP_TEXT);
  assert.equal(calls.length, 0);
});

test("email goes to the email agent alone, never merged with other agents", async () => {
  const { run, calls } = fakeRunner();
  const r = await orchestrate("Email me the Irvine market summary", idle, run);
  assert.deepEqual(r.agents, ["email"]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].agent, "email");
});

test("approval phrases route to email even during an active search", () => {
  assert.deepEqual(classify("approve 123456", { activeSearch: true }).agents, ["email"]);
  assert.deepEqual(classify("cancel email", { activeSearch: true }).agents, ["email"]);
});

// ---- cliArgs -----------------------------------------------------------------------------------------------------

test("cliArgs maps each agent to its skill script and keeps the message as one argument", () => {
  assert.deepEqual(cliArgs("market", "what's the market like in Irvine?"), { script: "market-stats/runMarket.ts", args: ["what's the market like in Irvine?"] });
  assert.equal(cliArgs("recommend", "more like #2").script, "similar-listings/runSimilar.ts");
  assert.equal(cliArgs("email", "approve 123456").script, "email-agent/runEmail.ts");
  assert.equal(cliArgs("knowledge", "What does DOM mean?").script, "rag-answer/runRag.ts");
  assert.deepEqual(cliArgs("search", "Show me more"), { script: "property-search/runSearch.ts", args: ["--more"] });
});

test("paging phrases of any politeness map to --more, but a new search that says 'more' does not", () => {
  for (const m of ["Can you show me more", "show me more", "More please", "next page", "could you show me more results?"]) {
    assert.deepEqual(cliArgs("search", m).args, ["--more"], m);
  }
  assert.deepEqual(cliArgs("search", "show me more homes in Irvine").args, ["show me more homes in Irvine"]);
});

test("cliArgs can never turn a message into a flag", () => {
  assert.deepEqual(cliArgs("search", "--sold homes in Irvine").args, ["sold homes in Irvine"]);
  assert.deepEqual(cliArgs("knowledge", "  --debug what is dom").args, ["debug what is dom"]);
  assert.deepEqual(cliArgs("search", "--session evil homes").args, ["session evil homes"]);
  // stripped to the plain paging word "more", which is the one legitimate way to reach --more
  assert.deepEqual(cliArgs("search", "---more").args, ["--more"]);
  assert.ok(cliArgs("market", "x".repeat(2000)).args[0].length <= 500);
});
