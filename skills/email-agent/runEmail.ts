// Email agent entry point. Called by ask-idx only (it is not visible to the model).
//   node runEmail.ts "<the user message>"
// Creates DRAFTS and shows a preview. An email is sent only when the message is exactly "approve <code>" with the
// code from the preview. Credentials come from .env.agent and are never printed or logged.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv, promisify } from "node:util";
import { handleEmail, type EmailDeps, type ListingRow } from "../../src/emailAgent.ts";
import { lastShownIds, listingsQuery, toListingRows } from "../../src/emailListings.ts";
import { gmailTransport, readEmailConfig } from "../../src/emailTransport.ts";

const run = promisify(execFile);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
try {
  // the email settings in .env.agent always win over anything inherited from the gateway's environment
  const fromFile = parseEnv(readFileSync(join(ROOT, ".env.agent"), "utf8"));
  for (const [k, v] of Object.entries(fromFile)) if (k.startsWith("EMAIL_") || process.env[k] === undefined) process.env[k] = v;
} catch {
  // use variables already in the environment
}
const message = process.argv.slice(2).join(" ").replace(/\s+/g, " ").trim().slice(0, 500);
const cfg = readEmailConfig(process.env);

async function marketSummary(city: string): Promise<string | null> {
  // the city was validated (letters, spaces, . ' - only) and is one argv element: no shell is involved
  const { stdout } = await run(process.execPath, [join(ROOT, "skills", "market-stats", "runMarket.ts"), `what is the market like in ${city}`], {
    cwd: ROOT,
    timeout: 90_000,
    maxBuffer: 2 * 1024 * 1024,
    env: process.env,
  });
  return stdout.trim().startsWith("Market summary:") ? stdout.trim() : null;
}

async function lastShownListings(): Promise<ListingRow[]> {
  let session: unknown;
  try {
    session = JSON.parse(readFileSync(join(ROOT, ".sessions", "default.json"), "utf8"));
  } catch {
    return [];
  }
  const ids = lastShownIds(session);
  if (ids.length === 0) return [];
  const { default: mysql } = await import("mysql2/promise");
  const conn = await mysql.createConnection({
    host: process.env.MYSQL_HOST,
    port: process.env.MYSQL_PORT ? Number(process.env.MYSQL_PORT) : undefined,
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    database: process.env.MYSQL_DATABASE,
  });
  try {
    const q = listingsQuery(ids);
    const [rows] = await conn.execute(q.sql, q.params);
    return toListingRows(rows as Record<string, unknown>[], ids);
  } finally {
    await conn.end();
  }
}

const deps: EmailDeps = {
  dir: join(ROOT, ".email"),
  now: () => Date.now(),
  policy: { allowedRecipients: cfg?.allowedRecipients ?? [] },
  // created lazily, so nodemailer is only loaded when an approved email is really being sent
  transport: cfg ? { send: async (mail) => (await gmailTransport(cfg)).send(mail) } : null,
  marketSummary,
  lastShownListings,
  secrets: [cfg?.password, process.env.MYSQL_PASSWORD, process.env.GEMINI_API_KEY],
};

try {
  console.log(await handleEmail(message, deps));
} catch {
  console.log("Sorry, I could not complete that email request. Nothing was sent.");
}
