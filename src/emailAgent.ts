// Email agent: turns a chat message into a DRAFT (never a sent email), and sends only on an exact approval message.
import {
  approveDraft,
  audit,
  cancelDraft,
  createDraft,
  DRAFT_TTL_MS,
  MAX_ATTEMPTS,
  MAX_BODY,
  normalizeAddress,
  pendingDraft,
  redact,
  type DraftKind,
  type EmailDraft,
  type Policy,
  type Transport,
} from "./emailDrafts.ts";
import { APPROVE, CANCEL, CONFIRM_WORDS } from "./emailPhrases.ts";

export const MAX_EMAIL_LISTINGS = 20; // well under the 50-row rule, and small enough that the whole email fits in the preview


export interface ListingRow {
  id: string;
  address: string;
  city: string;
  zip: string;
  price: number;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  type: string;
}

export interface EmailDeps {
  dir: string;
  now: () => number;
  policy: Policy;
  transport: Transport | null; // null: sending is not configured on this machine
  marketSummary(city: string): Promise<string | null>;
  lastShownListings(): Promise<ListingRow[]>;
  secrets: (string | undefined)[];
}

// --- templates -----------------------------------------------------------------------------------------------------

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

const SHORTENED = "\n(Shortened. Ask the assistant for the full report.)";
function fitSummary(summary: string, room: number): string {
  if (summary.length <= room) return summary;
  const limit = Math.max(0, room - SHORTENED.length);
  const cut = summary.lastIndexOf("\n", limit);
  return `${summary.slice(0, cut > 0 ? cut : limit).trimEnd()}${SHORTENED}`;
}

export function marketReportEmail(city: string, summary: string, date: string): { subject: string; body: string } {
  const head = `Weekly market report: ${city}\nGenerated ${date}\n\n`;
  const foot =
    "\n\nHow to read this: figures come from recently closed sales and current listings. Medians move partly because of which homes happened to sell. These are estimates, not appraisals or advice.\n\n- IDX Assistant";
  return { subject: `Weekly market report: ${city}`, body: `${head}${fitSummary(summary.trim(), MAX_BODY - head.length - foot.length)}${foot}` };
}

export function listingsEmail(rows: ListingRow[], date: string): { subject: string; body: string } {
  const shown = rows.slice(0, MAX_EMAIL_LISTINGS);
  const lines = shown.map((r, i) => {
    const facts = [r.beds != null ? `${r.beds} bd` : "", r.baths != null ? `${r.baths} ba` : "", r.sqft ? `${r.sqft.toLocaleString("en-US")} sqft` : ""].filter(Boolean).join(" | ");
    return `${i + 1}. ${r.address}, ${r.city}, CA ${r.zip}\n   ${money(r.price)} - ${r.type}${facts ? ` - ${facts}` : ""}`;
  });
  const body = `Listings from your recent search (${shown.length}), ${date}\n\n${lines.join("\n\n")}\n\nPrices are asking prices and may change.\n\n- IDX Assistant`;
  return { subject: `Your listing summary (${shown.length} homes)`, body };
}

// --- preview and replies -----------------------------------------------------------------------------------------

export function preview(d: EmailDraft, code: string): string {
  return [
    "Draft email (NOT sent yet)",
    `To: ${d.to}`,
    `Subject: ${d.subject}`,
    "----------------",
    d.body,
    "----------------",
    `To send it, reply exactly: approve ${code}`,
    "To discard it, reply: cancel email",
    `The code works once and expires in ${DRAFT_TTL_MS / 60000} minutes.`,
  ].join("\n");
}

const NOT_SET_UP = "Email is not set up on this assistant yet, so nothing was drafted or sent.";

// --- city extraction ---------------------------------------------------------------------------------------------

const CITY_OK = /^[A-Za-z][A-Za-z .'-]{1,38}$/;

export function extractCity(message: string): string | null {
  const m =
    message.match(/\b(?:in|for|about|of)\s+(?:the\s+)?([A-Z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]*){0,2})/) ??
    message.match(/\b([A-Z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]*){0,2})\s+(?:market|report|stats)\b/);
  if (!m) return null;
  const city = m[1].replace(/\s+(?:Market|Report|Stats)$/i, "").trim();
  return CITY_OK.test(city) ? city : null;
}

// --- the handler ---------------------------------------------------------------------------------------------------

export async function handleEmail(message: string, deps: EmailDeps): Promise<string> {
  const now = deps.now();
  const { dir } = deps;

  // 1. approval: the ONLY path that sends, and it needs the exact phrase with the code from the preview
  const ap = message.match(APPROVE);
  if (ap) {
    if (!deps.transport) return NOT_SET_UP;
    const r = await approveDraft(ap[1], dir, deps.transport, now);
    if (r.ok) return `Email sent to ${r.draft.to}.\nSubject: ${r.draft.subject}`;
    switch (r.reason) {
      case "no_pending":
        return "There is no draft waiting for approval (it may have expired). Nothing was sent.";
      case "wrong_code":
        return `That code does not match the pending draft. Nothing was sent. ${r.remaining} attempt${r.remaining === 1 ? "" : "s"} left.`;
      case "too_many_attempts":
        return `Too many wrong codes. The draft was discarded and nothing was sent. Ask for a new draft if you still want one.`;
      case "already_used":
        return "That draft was already approved. Nothing more was sent.";
      case "send_failed":
        return "The email could not be sent. Please ask for a new draft to try again.";
    }
  }
  if (CANCEL.test(message)) {
    return cancelDraft(dir, now) ? "Draft discarded. Nothing was sent." : "There is no draft to discard.";
  }
  if (CONFIRM_WORDS.test(message)) {
    // a bare "yes" or "send it" is never enough
    const p = pendingDraft(dir, now);
    return p
      ? `To send the email, reply with the approval code shown in the draft, written as: approve <code>.\nTo discard it, reply: cancel email`
      : "There is no draft waiting for approval.";
  }

  // 2. a new draft
  if (!deps.transport || deps.policy.allowedRecipients.length === 0) return NOT_SET_UP;

  const mentioned = [...message.matchAll(/[^\s<>,;()"']+@[^\s<>,;()"']+/g)].map((m) => normalizeAddress(m[0]));
  const allowed = deps.policy.allowedRecipients.map((a) => a.toLowerCase());
  let to = allowed[0];
  if (mentioned.length > 0) {
    const ok = mentioned.filter((a): a is string => !!a && allowed.includes(a));
    if (ok.length === 0 || ok.length !== mentioned.length) {
      audit(dir, now, "blocked_recipient", "-", "named address not on the allowlist");
      return "I can only email addresses on the approved list, and that address is not on it. Nothing was drafted or sent.";
    }
    to = ok[0];
  }

  const wantsListings = /\b(listings?|homes?|results?|properties|condos?|houses?|search)\b/i.test(message);
  const refersBack = /\b(these|those|them|my (?:search|results)|last search|results|i just (?:saw|viewed))\b/i.test(message);
  const wantsMarket = /\b(market|report|trends?|stats|statistics|prices?)\b/i.test(message);
  const kind: DraftKind | null = wantsListings && refersBack ? "listings" : wantsMarket ? "market" : wantsListings ? "listings" : null;
  if (!kind) return "What should the email contain? I can draft a market report for a city, or a summary of the listings you just viewed.";

  const date = new Date(now).toISOString().slice(0, 10);
  let subject: string;
  let body: string;
  if (kind === "market") {
    const city = extractCity(message);
    if (!city) return "Which California city should the market report cover? For example: email me the market report for Irvine.";
    const summary = await deps.marketSummary(city);
    if (!summary) return `I could not find market data for ${city}. Nothing was drafted.`;
    ({ subject, body } = marketReportEmail(city, summary, date));
  } else {
    const rows = await deps.lastShownListings();
    if (rows.length === 0) return "I do not have recent search results to email. Run a search first, then ask me to email them.";
    ({ subject, body } = listingsEmail(rows, date));
  }

  const r = createDraft({ kind, to, subject, body }, deps.policy, dir, now);
  if (!r.ok) {
    const why = r.reason === "recipient_not_allowed" ? "that address is not on the approved list" : "the draft did not pass the safety checks";
    return `I could not create the draft because ${why}. Nothing was sent.`;
  }
  return redact(preview(r.draft, r.code), deps.secrets);
}

export { MAX_ATTEMPTS };
