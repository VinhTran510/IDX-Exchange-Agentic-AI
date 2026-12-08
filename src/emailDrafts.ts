// Draft-then-approve email engine. Nothing in this file can send mail without a matching, unexpired, one-time
// approval code. The transport that actually delivers mail is injected, so every rule here is unit-testable.
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const DRAFT_TTL_MS = 15 * 60 * 1000;
export const MAX_ATTEMPTS = 3;
export const MAX_SUBJECT = 150;
export const MAX_BODY = 3000; // the whole body fits in the WhatsApp preview, so the user approves exactly what is sent

export type DraftKind = "market" | "listings";
export type DraftStatus = "pending" | "sending" | "sent" | "cancelled" | "expired" | "failed";

export interface EmailDraft {
  id: string;
  kind: DraftKind;
  to: string;
  subject: string;
  body: string;
  createdAt: number;
  expiresAt: number;
  codeHash: string;
  attempts: number;
  status: DraftStatus;
}

export interface Mail {
  to: string;
  subject: string;
  text: string; // plain text only: content from listings can never inject markup
}
export interface Transport {
  send(mail: Mail): Promise<void>;
}
export interface Policy {
  allowedRecipients: string[];
}

// ---------------------------------------------------------------------------------------------------------------

const ADDRESS = /^[^\s@,;<>"'()\\\u0000-\u001f]+@[^\s@,;<>"'()\\\u0000-\u001f]+\.[^\s@,;<>"'()\\\u0000-\u001f]+$/;

export function normalizeAddress(raw: string): string | null {
  const a = raw.trim().toLowerCase();
  return a.length <= 254 && ADDRESS.test(a) ? a : null;
}

/** Replace any secret value in text with [redacted]. Used on anything that could reach a log or a message. */
export function redact(text: string, secrets: (string | undefined)[]): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join("[redacted]");
  return out;
}

export function codeHash(id: string, code: string): string {
  return createHash("sha256").update(`${id}:${code}`).digest("hex");
}

const draftPath = (dir: string, id: string) => join(dir, "drafts", `${id}.json`);
const lockPath = (dir: string, id: string) => join(dir, "drafts", `${id}.lock`);

function ensure(dir: string): void {
  mkdirSync(join(dir, "drafts"), { recursive: true, mode: 0o700 });
}

/** One line per event. Never the body, the code or any secret: only the id, the kind and a short reason. */
export function audit(dir: string, now: number, event: string, id = "-", detail = "-"): void {
  try {
    ensure(dir);
    appendFileSync(join(dir, "audit.log"), `${new Date(now).toISOString()}\t${event}\t${id}\t${detail.replace(/[\t\r\n]/g, " ").slice(0, 80)}\n`);
  } catch {
    // auditing must never break the flow
  }
}

export function saveDraft(dir: string, d: EmailDraft): void {
  ensure(dir);
  writeFileSync(draftPath(dir, d.id), JSON.stringify(d), { mode: 0o600 });
}

export function loadDrafts(dir: string): EmailDraft[] {
  const folder = join(dir, "drafts");
  if (!existsSync(folder)) return [];
  const out: EmailDraft[] = [];
  for (const f of readdirSync(folder)) {
    if (!f.endsWith(".json")) continue;
    try {
      out.push(JSON.parse(readFileSync(join(folder, f), "utf8")) as EmailDraft);
    } catch {
      // skip unreadable files
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

/** The single pending draft, if it has not expired. Expired drafts are marked as such on the way. */
export function pendingDraft(dir: string, now: number): EmailDraft | null {
  for (const d of loadDrafts(dir)) {
    if (d.status !== "pending") continue;
    if (now > d.expiresAt) {
      saveDraft(dir, { ...d, status: "expired" });
      audit(dir, now, "expired", d.id, d.kind);
      continue;
    }
    return d;
  }
  return null;
}

export const hasPendingDraft = (dir: string, now: number) => pendingDraft(dir, now) !== null;

// ---------------------------------------------------------------------------------------------------------------

export type CreateResult =
  | { ok: true; draft: EmailDraft; code: string }
  | { ok: false; reason: "recipient_not_allowed" | "bad_subject" | "bad_body" | "no_recipients_configured" };

export function createDraft(
  input: { kind: DraftKind; to: string; subject: string; body: string },
  policy: Policy,
  dir: string,
  now: number,
): CreateResult {
  const allowed = policy.allowedRecipients.map((a) => normalizeAddress(a)).filter((a): a is string => !!a);
  if (allowed.length === 0) return { ok: false, reason: "no_recipients_configured" };
  const to = normalizeAddress(input.to);
  if (!to || !allowed.includes(to)) {
    audit(dir, now, "blocked_recipient", "-", input.kind);
    return { ok: false, reason: "recipient_not_allowed" };
  }
  const subject = input.subject.trim();
  if (!subject || subject.length > MAX_SUBJECT || /[\r\n\u0000]/.test(input.subject)) return { ok: false, reason: "bad_subject" };
  const body = input.body.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  if (!body || body.length > MAX_BODY) return { ok: false, reason: "bad_body" };

  // a new draft replaces the old one: only the newest code can ever send
  for (const d of loadDrafts(dir)) {
    if (d.status === "pending") {
      saveDraft(dir, { ...d, status: "cancelled" });
      audit(dir, now, "superseded", d.id, d.kind);
    }
  }
  const id = randomBytes(4).toString("hex");
  const code = String(randomInt(100000, 1000000));
  const draft: EmailDraft = {
    id,
    kind: input.kind,
    to,
    subject,
    body,
    createdAt: now,
    expiresAt: now + DRAFT_TTL_MS,
    codeHash: codeHash(id, code),
    attempts: 0,
    status: "pending",
  };
  saveDraft(dir, draft);
  audit(dir, now, "drafted", id, input.kind);
  return { ok: true, draft, code };
}

export type ApproveResult =
  | { ok: true; draft: EmailDraft }
  | { ok: false; reason: "no_pending" | "wrong_code" | "too_many_attempts" | "already_used" | "send_failed"; remaining?: number };

export async function approveDraft(code: string, dir: string, transport: Transport, now: number): Promise<ApproveResult> {
  const d = pendingDraft(dir, now);
  if (!d) {
    audit(dir, now, "approve_no_pending");
    return { ok: false, reason: "no_pending" };
  }
  const given = Buffer.from(codeHash(d.id, code.trim()));
  const want = Buffer.from(d.codeHash);
  if (given.length !== want.length || !timingSafeEqual(given, want)) {
    const attempts = d.attempts + 1;
    if (attempts >= MAX_ATTEMPTS) {
      saveDraft(dir, { ...d, attempts, status: "cancelled" });
      audit(dir, now, "too_many_attempts", d.id, d.kind);
      return { ok: false, reason: "too_many_attempts" };
    }
    saveDraft(dir, { ...d, attempts });
    audit(dir, now, "wrong_code", d.id, `attempt ${attempts}`);
    return { ok: false, reason: "wrong_code", remaining: MAX_ATTEMPTS - attempts };
  }
  // one-time: whoever creates the lock file first may send; anyone else is told the draft is used up
  try {
    writeFileSync(lockPath(dir, d.id), "", { flag: "wx", mode: 0o600 });
  } catch {
    return { ok: false, reason: "already_used" };
  }
  saveDraft(dir, { ...d, status: "sending" });
  try {
    await transport.send({ to: d.to, subject: d.subject, text: d.body });
  } catch (err) {
    saveDraft(dir, { ...d, status: "failed" });
    const e = err as { code?: unknown; responseCode?: unknown; name?: unknown };
    const safe = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 30) : "");
    audit(dir, now, "send_failed", d.id, [safe(e?.code), safe(e?.responseCode), safe(e?.name)].filter(Boolean).join(" ") || "error"); // codes only, never the message: it may hold credentials
    return { ok: false, reason: "send_failed" };
  }
  saveDraft(dir, { ...d, status: "sent" });
  audit(dir, now, "sent", d.id, d.kind);
  return { ok: true, draft: d };
}

export function cancelDraft(dir: string, now: number): boolean {
  const d = pendingDraft(dir, now);
  if (!d) return false;
  saveDraft(dir, { ...d, status: "cancelled" });
  audit(dir, now, "cancelled", d.id, d.kind);
  return true;
}
