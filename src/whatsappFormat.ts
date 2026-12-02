// Presentation layer for WhatsApp: turns the plain listing cards the search skills print into compact, scannable cards,
// and keeps one reply inside one message. Text that does not look like a card is passed through untouched, so this can
// never lose information, and running it twice changes nothing.

export const MAX_REPLY_CHARS = 3800; // the WhatsApp channel splits at 4000; stay under it so a reply is one message
export const BOLD = "**"; // OpenClaw converts Markdown **bold** to WhatsApp bold when it sends

const CARD_START = /^\s*(\d+)\.\s+(\$[\d,]+)\s+-\s+(.+?)\s+in\s+(.+?)\s*$/;
const STATS = /^\s*(?:[^|]+?\s(?:bd|ba|sqft|photos?))(?:\s*\|\s*[^|]+?\s(?:bd|ba|sqft|photos?))*\s*$/;
const EXTRA = /^\s*(?:Similar because:|Price check:)/;

const num = (s: string) => Number(s.replace(/,/g, ""));
const grouped = (n: string) => (Number.isFinite(num(n)) && n.trim() !== "" ? num(n).toLocaleString("en-US") : n);

function formatStats(line: string): string {
  const out: string[] = [];
  for (const part of line.split("|").map((p) => p.trim()).filter(Boolean)) {
    const m = part.match(/^(\S+)\s*(bd|ba|sqft|photos?)$/);
    if (!m) {
      out.push(part);
      continue;
    }
    const [, value, unit] = m;
    if (unit === "bd") out.push(`🛏 ${value} bd`);
    else if (unit === "ba") out.push(`🛁 ${value} ba`);
    else if (unit === "sqft") out.push(`📐 ${grouped(value)} sqft`);
    else out.push(`📸 ${value} ${unit}`);
  }
  return out.join(" · ");
}

export function formatListings(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(CARD_START);
    const address = lines[i + 1]?.trim();
    // a card is "N. $price - Type in City" followed by an address line; anything else is left alone
    if (!m || !address || CARD_START.test(address) || address === "") {
      out.push(/^Filters: /.test(lines[i]) ? `🔎 ${lines[i]}` : lines[i]);
      continue;
    }
    const [, n, price, type, city] = m;
    out.push(`${BOLD}${n}. ${address}${BOLD}`);
    out.push(`💰 ${price} · ${type} · ${city}`);
    i += 1; // the address line
    if (lines[i + 1] && STATS.test(lines[i + 1])) {
      out.push(formatStats(lines[i + 1]));
      i += 1;
    }
    // optional flags line ("View | HOA $393/mo"), until a blank line, the next card, or the card's extra lines
    const next = lines[i + 1];
    if (next && next.trim() && !CARD_START.test(next) && !EXTRA.test(next) && !STATS.test(next) && !/^(?:Ask for page|Say |Price checks |Because you liked)/.test(next.trim())) {
      out.push(`✨ ${next.split("|").map((p) => p.trim()).filter(Boolean).join(" · ")}`);
      i += 1;
    }
    // recommendation cards keep their "Similar because" and "Price check" lines
    while (lines[i + 1] && EXTRA.test(lines[i + 1])) {
      out.push(lines[i + 1].trim());
      i += 1;
    }
    out.push("");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Keep one reply inside one WhatsApp message: cut at the last paragraph break under the limit and say so. */
export function fitToLimit(text: string, max = MAX_REPLY_CHARS): string {
  if (text.length <= max) return text;
  const note = "\n\n(Shortened to fit one message. Ask for more to continue.)";
  const room = max - note.length;
  const cut = text.lastIndexOf("\n\n", room);
  return `${text.slice(0, cut > room * 0.5 ? cut : room).trimEnd()}${note}`;
}

export function formatForWhatsApp(text: string): string {
  return fitToLimit(formatListings(text));
}

export const FALLBACK_TEXT = "Sorry, I hit an issue. Please try again.";
