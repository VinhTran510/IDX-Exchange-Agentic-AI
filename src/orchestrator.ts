// Week 9 coordinator: decides which specialist agent(s) a message belongs to, runs them (in parallel when a
// message needs more than one) and merges the answers. Pure logic: the actual agents are injected, so the
// whole routing table can be unit-tested without a database, a network or an LLM.

export type AgentName = "search" | "market" | "recommend" | "knowledge" | "email";

export interface RouteContext {
  /** True when this chat has a search in progress (so a short reply like "under 1.2M" belongs to it). */
  activeSearch: boolean;
  /** True while an email draft is waiting for approval, so "yes" / "send it" reach the email agent (which never sends on them). */
  pendingEmail?: boolean;
  /** Lowercase city names the data knows about. Used to tell "what is DOM" from "what is DOM in Irvine". */
  cities?: string[];
}

export interface Classification {
  agents: AgentName[]; // empty = not something this assistant handles
  reasons: string[]; // which rules fired, for debugging and tests
}

/**
 * "show me more", "can you show me more please", "next page", "more results", or just "more". The message has to END
 * after "more", so "show me more homes in Irvine" (a new search) and "more like #2" (recommend) are not paging.
 */
export const PAGING =
  /\b(?:show|see|give|get|load)(?: me)?(?: some)?(?: more)(?: results| listings| homes| options)?(?: please)?\s*[.!?]*\s*$|^\s*(?:more|next)(?: please)?\s*[.!?]*\s*$|\bnext page\b|\bmore results\b/i;

import { APPROVE as EMAIL_APPROVE, CANCEL as EMAIL_CANCEL, CONFIRM_WORDS as EMAIL_CONFIRM } from "./emailPhrases.ts";

const HOUSING = "(?:homes?|houses?|condos?|condominiums?|townhomes?|townhouses?|properties|property|listings?|apartments?|places?|duplexes|duplex)";

// --- recommend: "more like #2", "similar to 380 Dearborn Street" -----------------------------------------
const RECOMMEND = /\b(?:more like|similar (?:to|homes?|listings?|properties)|(?:homes?|houses?|listings?) like|comparable to|others? like)\b|\blike (?:#|number |no\.? |option )?\d+\b/;

// --- knowledge: definitions and data-dictionary questions ---------------------------------------------------
const DEFINE_STRONG: [string, RegExp][] = [
  ["what-does-mean", /\bwhat\s+(?:does|do)\b.+\bmeans?\b/],
  ["what-is-a", /\bwhat\s*(?:'s|s| is| are)\s+(?:a|an)\s+(?!(?:good|great|decent|fair|typical|average|reasonable|nice|better|best|\d))\w/],
  ["define", /\b(?:define|definition of|meaning of|stands? for|explain (?:what|the term|the difference))\b/],
  ["difference-between", /\bdifference between\b/],
  ["columns", /\bwhat\s+(?:columns?|fields?)\b|\b(?:columns?|fields?)\s+(?:are\s+)?(?:in|of)\b/],
  ["identifier", /\b[a-z]+_[a-z0-9_]+\b/],
];
const GLOSSARY = /\b(?:dom|cdom|escrow|contingenc(?:y|ies)|earnest money|cap rate|list-to-close|sale-to-list|list to close|mls|appraisal|closing costs?|pmi|amortization|short sale|reo)\b/;
const ASKING = /\b(?:what|explain|define|meaning|mean|means|stands)\b/;

// --- market: trends, medians, "what did homes sell for" -----------------------------------------------------
const MARKET_EXPLICIT =
  /\b(?:markets?|trends?|trending|appreciat\w*|inventory|months of supply|good time to (?:buy|sell)|buyer'?s market|seller'?s market|sold for|sell for|selling for|worth|going for|go for)\b|\bprices?\s+(?:are |is |have |has )?(?:rising|falling|going up|going down|dropping|increasing|decreasing|climbing|up|down)\b|\b(?:rising|falling|dropping|climbing)\s+prices?\b/;
const MARKET_METRIC = /\b(?:median|average|avg|days on market|list-to-close|sale-to-list|sales|price per (?:sq|square))\b/;

// --- search ---------------------------------------------------------------------------------------------------
const SEARCH_STRONG = [
  new RegExp(`\\b(?:find|search|looking|look for|want|need)\\b.*\\b${HOUSING}\\b`),
  PAGING,
  /\b(?:start over|new search|reset my search)\b/,
];
const SEARCH_WEAK = [
  new RegExp(`\\b(?:show|give|get|see|list|any)\\b.*\\b${HOUSING}\\b`),
  /\b\d+\s*\+?\s*(?:bed|beds|bedroom|bedrooms|br|bd|bath|baths|bathroom|bathrooms)\b/,
  /\b(?:under|below|over|above|max|up to|at most|at least|around)\s*\$?\d/,
  /\baffordable\b|\bcheap(?:er|est)?\b|\bbudget\b/,
  /\bwith (?:a )?(?:pool|view)\b|\bno hoa\b/,
];
// Short replies to the assistant's own questions ("What is your budget?", "condo, townhome, or single family?").
const FOLLOW_UP = /\$?\d[\d,.]*\s*(?:k|m|million|thousand)?\b|\b(?:condos?|townhomes?|townhouses?|single family|houses?|any|anything|no preference|doesn'?t matter|yes|no|only|also|add|remove|without|instead)\b/;

const EMAIL = /\be-?mail(?:s|ing)?\b/;

const mentionsPlace = (lower: string, cities: string[] | undefined) =>
  /\b9\d{4}\b/.test(lower) || (cities ?? []).some((c) => c && new RegExp(`\\b${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(lower));

export function classify(message: string, ctx: RouteContext): Classification {
  const lower = message.toLowerCase().replace(/\s+/g, " ").trim();
  const reasons: string[] = [];
  const hit = (label: string) => reasons.push(label);

  if (!lower) return { agents: [], reasons: ["empty"] };
  if (EMAIL_APPROVE.test(message) || EMAIL_CANCEL.test(message)) return { agents: ["email"], reasons: ["email-approval-phrase"] };
  if (ctx.pendingEmail && EMAIL_CONFIRM.test(message)) return { agents: ["email"], reasons: ["email-pending-confirm"] };
  if (EMAIL.test(lower)) return { agents: ["email"], reasons: ["email"] };

  // A place is a known city, a ZIP code, or (when no city list is available) a capitalized name after "in": "in Pasadena".
  const place = mentionsPlace(lower, ctx.cities) || /\b(?:in|near|around)\s+(?!Real Estate\b)[A-Z][a-z]/.test(message);
  const recommend = RECOMMEND.test(lower);
  if (recommend) hit("recommend");

  const strongDefine = DEFINE_STRONG.filter(([, r]) => r.test(lower)).map(([n]) => n);
  const glossaryAsk = GLOSSARY.test(lower) && ASKING.test(lower);

  const marketExplicit = MARKET_EXPLICIT.test(lower);
  const marketMetric = MARKET_METRIC.test(lower) && place; // "median price in Irvine", not "what is a median"
  const market = marketExplicit || marketMetric;
  if (market) hit(marketExplicit ? "market-explicit" : "market-metric+place");

  // A definition question wins over a market metric word unless a place is named ("what is the average DOM in Irvine").
  let knowledge = false;
  if (strongDefine.length > 0 && !(market && strongDefine.every((n) => n === "what-is-a") && place)) {
    knowledge = true;
    hit(`knowledge:${strongDefine.join(",")}`);
  } else if (glossaryAsk && !market) {
    knowledge = true;
    hit("knowledge:glossary");
  }

  const searchStrong = !recommend && SEARCH_STRONG.some((r) => r.test(lower));
  const searchWeak = SEARCH_WEAK.some((r) => r.test(lower));
  const others = recommend || market || knowledge;
  let search = searchStrong;
  if (searchStrong) hit("search-strong");
  if (!search && searchWeak && !others) {
    search = true;
    hit("search-weak");
  }
  const words = lower.split(" ").length;
  // A reply to the assistant's own question: a price, bed count or property type in a short message, or (nearly) just a city name.
  if (!search && !others && ctx.activeSearch && ((words <= 8 && FOLLOW_UP.test(lower)) || (words <= 3 && mentionsPlace(lower, ctx.cities)))) {
    search = true;
    hit("search-follow-up");
  }

  const agents: AgentName[] = [];
  if (search) agents.push("search");
  if (recommend) agents.push("recommend");
  if (market) agents.push("market");
  if (knowledge) agents.push("knowledge");
  return { agents, reasons: agents.length ? reasons : ["no-match"] };
}

// ---------------------------------------------------------------------------------------------------------

export const HELP_TEXT =
  "I can help with California real estate: finding homes (for example '3 bed condos in Irvine under $1.5M'), market statistics ('What's the market like in Irvine?'), homes similar to one you liked ('more like #2'), and definitions ('What does DOM mean?').";

const SECTION_TITLE: Record<AgentName, string> = {
  search: "Homes",
  recommend: "Similar homes",
  market: "Market",
  knowledge: "Definitions",
  email: "Email",
};
const UNAVAILABLE: Record<AgentName, string> = {
  search: "Home search is unavailable right now.",
  recommend: "Similar-home suggestions are unavailable right now.",
  market: "Market statistics are unavailable right now.",
  knowledge: "Definitions are unavailable right now.",
  email: "Email is unavailable right now. Nothing was sent.",
};

/** Runs one specialist and returns its text. Injected so tests need no database or network. */
export type AgentRunner = (agent: AgentName, message: string) => Promise<string>;

export interface Orchestration {
  text: string;
  agents: AgentName[];
}

export async function orchestrate(message: string, ctx: RouteContext, run: AgentRunner): Promise<Orchestration> {
  const { agents } = classify(message, ctx);
  if (agents.length === 0) return { text: HELP_TEXT, agents };
  // Email is never combined with other agents: a draft or an approval is its own, single step.
  const real = agents.includes("email") ? (["email"] as AgentName[]) : agents;
  if (real.length === 1) {
    try {
      return { text: (await run(real[0], message)).trim() || UNAVAILABLE[real[0]], agents };
    } catch {
      return { text: UNAVAILABLE[real[0]], agents };
    }
  }

  // Mixed intent: run the specialists in parallel and merge. One failing never loses the others.
  const settled = await Promise.allSettled(real.map((a) => run(a, message)));
  const sections = settled.map((s, i) => {
    const a = real[i];
    const body = s.status === "fulfilled" && s.value.trim() ? s.value.trim() : UNAVAILABLE[a];
    return `**${SECTION_TITLE[a]}**\n${body}`;
  });
  return { text: sections.join("\n\n"), agents };
}

/**
 * Command-line arguments for each specialist's existing skill script. The message is a single argv element and is
 * never put through a shell. Leading dashes are removed so a message can never be read as a flag like --sold.
 */
export function cliArgs(agent: AgentName, message: string): { script: string; args: string[] } {
  const safe = message.replace(/\s+/g, " ").replace(/^[\s-]+/, "").slice(0, 500);
  switch (agent) {
    case "search":
      return PAGING.test(safe)
        ? { script: "property-search/runSearch.ts", args: ["--more"] }
        : { script: "property-search/runSearch.ts", args: [safe] };
    case "market":
      return { script: "market-stats/runMarket.ts", args: [safe] };
    case "recommend":
      return { script: "similar-listings/runSimilar.ts", args: [safe] };
    case "knowledge":
      return { script: "rag-answer/runRag.ts", args: [safe] };
    case "email":
      return { script: "email-agent/runEmail.ts", args: [safe] };
  }
}
