// Single entry point for the IDX real-estate assistant.
//   node runAsk.ts "<the user message>"
// Classifies the message, runs the right specialist skill(s) (in parallel for mixed intent) and prints one answer.
import { execFile } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { classify, cliArgs, orchestrate, type AgentRunner } from "../../src/orchestrator.ts";
import { hasPendingDraft } from "../../src/emailDrafts.ts";
import { FALLBACK_TEXT, formatForWhatsApp } from "../../src/whatsappFormat.ts";

const run = promisify(execFile);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SKILLS = join(ROOT, "skills");
const SESSION_FILE = join(ROOT, ".sessions", "default.json");
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const AGENT_TIMEOUT_MS = 90_000;

const message = process.argv.slice(2).join(" ").replace(/\s+/g, " ").trim().slice(0, 500);

function loadCities(): string[] {
  for (const p of [join(SKILLS, "property-query-parser", "cities.txt")]) {
    try {
      return readFileSync(p, "utf8").split("\n").map((l) => l.trim().toLowerCase()).filter(Boolean);
    } catch {
      // try the next location
    }
  }
  return [];
}

/** A search is "in progress" when its session file exists and has not expired. */
function activeSearch(): boolean {
  try {
    return existsSync(SESSION_FILE) && Date.now() - statSync(SESSION_FILE).mtimeMs < SESSION_TTL_MS;
  } catch {
    return false;
  }
}

const runAgent: AgentRunner = async (agent, msg) => {
  const { script, args } = cliArgs(agent, msg);
  // no shell: the message is a single argv element
  const { stdout } = await run(process.execPath, [join(SKILLS, script), ...args], {
    cwd: ROOT,
    timeout: AGENT_TIMEOUT_MS,
    maxBuffer: 2 * 1024 * 1024,
    env: process.env,
  });
  return stdout;
};

/** One line per message (time, agents, rules fired, message) so routing can be checked after the fact. Never blocks an answer. */
function logRoute(agents: string[], reasons: string[]): void {
  try {
    const dir = join(ROOT, "knowledge");
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, "ask-calls.log"), `${new Date().toISOString()}\t${agents.join("+") || "none"}\t${reasons.join("|")}\t${message}\n`);
  } catch {
    // ignore
  }
}

try {
  const ctx = { activeSearch: activeSearch(), cities: loadCities(), pendingEmail: hasPendingDraft(join(ROOT, ".email"), Date.now()) };
  const c = classify(message, ctx);
  logRoute(c.agents, c.reasons);
  const result = await orchestrate(message, ctx, runAgent);
  console.log(formatForWhatsApp(result.text));
} catch {
  // last resort: never let a crash or stack trace reach the chat
  console.log(FALLBACK_TEXT);
}
