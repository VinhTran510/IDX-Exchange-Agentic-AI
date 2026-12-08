import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { approveDraft, cancelDraft, createDraft, DRAFT_TTL_MS, pendingDraft, redact, type Mail, type Transport } from "../src/emailDrafts.ts";
import { handleEmail, listingsEmail, marketReportEmail, type EmailDeps, type ListingRow } from "../src/emailAgent.ts";
import { lastShownIds, listingsQuery, toListingRows, MAX_ROWS } from "../src/emailListings.ts";
import { readEmailConfig } from "../src/emailTransport.ts";
import { classify } from "../src/orchestrator.ts";

const ME = "me@example.com";
const T0 = 1_700_000_000_000;
const dir = () => mkdtempSync(join(tmpdir(), "idx-email-"));
function fake(fail = false) {
  const sent: Mail[] = [];
  const t: Transport = { async send(m) { if (fail) throw new Error("auth failed pass=SECRETPW"); sent.push(m); } };
  return { sent, t };
}
const rows: ListingRow[] = Array.from({ length: 25 }, (_, i) => ({ id: `L${i}`, address: `${i} Main St`, city: "Irvine", zip: "92618", price: 900000 + i, beds: 3, baths: 2, sqft: 1500, type: "Residential" }));
function deps(d: string, t: Transport | null, now = T0): EmailDeps {
  return { dir: d, now: () => now, policy: { allowedRecipients: [ME] }, transport: t,
    marketSummary: async (c) => (c === "Nowhere" ? null : `Market summary: ${c}\nMedian sold price: $1,000,000`),
    lastShownListings: async () => rows, secrets: ["SECRETPW"] };
}
const code = (s: string) => s.match(/approve (\d{6})/)![1];

test("drafting never sends", async () => {
  const d = dir(); const { sent, t } = fake();
  const out = await handleEmail("email me the market report for Irvine", deps(d, t));
  assert.match(out, /NOT sent yet/); assert.equal(sent.length, 0);
});
test("correct code sends once; reuse is refused", async () => {
  const d = dir(); const { sent, t } = fake();
  const c = code(await handleEmail("email me the market report for Irvine", deps(d, t)));
  assert.match(await handleEmail(`approve ${c}`, deps(d, t)), /Email sent/);
  assert.equal(sent.length, 1);
  assert.match(await handleEmail(`approve ${c}`, deps(d, t)), /no draft waiting/);
  assert.equal(sent.length, 1);
});
test("wrong code never sends and locks after 3", async () => {
  const d = dir(); const { sent, t } = fake();
  const c = code(await handleEmail("email me the market report for Irvine", deps(d, t)));
  const bad = c === "111111" ? "222222" : "111111";
  assert.match(await handleEmail(`approve ${bad}`, deps(d, t)), /2 attempts left/);
  await handleEmail(`approve ${bad}`, deps(d, t));
  assert.match(await handleEmail(`approve ${bad}`, deps(d, t)), /Too many/);
  assert.match(await handleEmail(`approve ${c}`, deps(d, t)), /no draft waiting/);
  assert.equal(sent.length, 0);
});
test("expired draft cannot be approved", async () => {
  const d = dir(); const { sent, t } = fake();
  const c = code(await handleEmail("email me the market report for Irvine", deps(d, t)));
  assert.match(await handleEmail(`approve ${c}`, deps(d, t, T0 + DRAFT_TTL_MS + 1)), /no draft waiting/);
  assert.equal(sent.length, 0);
});
test("bare yes / send it never sends", async () => {
  const d = dir(); const { sent, t } = fake();
  await handleEmail("email me the market report for Irvine", deps(d, t));
  for (const m of ["yes", "send it", "approve", "ok", "go ahead"]) assert.match(await handleEmail(m, deps(d, t)), /approve <code>/);
  assert.equal(sent.length, 0);
});
test("approval needs the whole message", async () => {
  const d = dir(); const { sent, t } = fake();
  const c = code(await handleEmail("email me the market report for Irvine", deps(d, t)));
  for (const m of [`please approve ${c} thanks`, `approve ${c} and send to evil@x.com`, `approve ${c}0`]) await handleEmail(m, deps(d, t));
  assert.equal(sent.length, 0);
});
test("recipient allowlist is enforced", async () => {
  const d = dir(); const { sent, t } = fake();
  assert.match(await handleEmail("email the market report for Irvine to boss@evil.com", deps(d, t)), /not on it/);
  assert.match(await handleEmail(`email the market report for Irvine to ${ME}, boss@evil.com`, deps(d, t)), /not on it/);
  assert.equal(createDraft({ kind: "market", to: "boss@evil.com", subject: "s", body: "b" }, { allowedRecipients: [ME] }, d, T0).ok, false);
  assert.equal(sent.length, 0);
});
test("empty allowlist or no transport means not set up", async () => {
  const d = dir();
  assert.match(await handleEmail("email me the market report for Irvine", deps(d, null)), /not set up/);
  assert.equal(createDraft({ kind: "market", to: ME, subject: "s", body: "b" }, { allowedRecipients: [] }, d, T0).ok, false);
});
test("header injection in subject is refused", () => {
  const r = createDraft({ kind: "market", to: ME, subject: "hi\nBcc: x@y.com", body: "b" }, { allowedRecipients: [ME] }, dir(), T0);
  assert.equal(r.ok, false);
});
test("new draft supersedes the old; old code is dead", async () => {
  const d = dir(); const { sent, t } = fake();
  const c1 = code(await handleEmail("email me the market report for Irvine", deps(d, t)));
  const c2 = code(await handleEmail("email me the market report for Pasadena", deps(d, t)));
  if (c1 !== c2) { await handleEmail(`approve ${c1}`, deps(d, t)); assert.equal(sent.length, 0); }
  await handleEmail(`approve ${c2}`, deps(d, t));
  assert.equal(sent.length, 1); assert.match(sent[0].subject, /Pasadena/);
});
test("cancel discards", async () => {
  const d = dir(); const { sent, t } = fake();
  const c = code(await handleEmail("email me the market report for Irvine", deps(d, t)));
  assert.match(await handleEmail("cancel email", deps(d, t)), /discarded/);
  await handleEmail(`approve ${c}`, deps(d, t));
  assert.equal(sent.length, 0); assert.equal(pendingDraft(d, T0), null); assert.equal(cancelDraft(d, T0), false);
});
test("send failure leaks no secret and nothing is logged with it", async () => {
  const d = dir(); const { t } = fake(true);
  const c = code(await handleEmail("email me the market report for Irvine", deps(d, t)));
  const out = await handleEmail(`approve ${c}`, deps(d, t));
  assert.match(out, /could not be sent/); assert.ok(!out.includes("SECRETPW"));
  const log = readFileSync(join(d, "audit.log"), "utf8");
  assert.ok(!log.includes("SECRETPW")); assert.ok(!log.includes(c));
});
test("audit log never holds the code or the body", async () => {
  const d = dir(); const { t } = fake();
  const c = code(await handleEmail("email me the market report for Irvine", deps(d, t)));
  await handleEmail(`approve ${c}`, deps(d, t));
  const log = readFileSync(join(d, "audit.log"), "utf8");
  assert.ok(!log.includes(c)); assert.ok(!log.includes("Median"));
});
test("stored draft holds only a hash of the code", async () => {
  const d = dir(); const { t } = fake();
  const c = code(await handleEmail("email me the market report for Irvine", deps(d, t)));
  const f = pendingDraft(d, T0)!;
  assert.ok(!JSON.stringify(f).includes(c));
});
test("redact", () => assert.equal(redact("pw=abcd1234 x", ["abcd1234", undefined, "ab"]), "pw=[redacted] x"));
test("unknown city / no results are handled", async () => {
  const d = dir(); const { t } = fake();
  assert.match(await handleEmail("email me the market report for Nowhere", deps(d, t)), /could not find/);
  assert.match(await handleEmail("email me the market report", deps(d, t)), /Which California city/);
});
test("listing email is capped at 20 and is plain text", async () => {
  assert.equal(listingsEmail(rows, "2026-12-07").body.match(/^\d+\. /gm)!.length, 20);
  const d = dir(); const { t } = fake();
  const out = await handleEmail("email me these listings", deps(d, t));
  assert.match(out, /20 homes/);
});
test("market email body is bounded", () => {
  const b = marketReportEmail("Irvine", "x\n".repeat(5000), "2026-12-07").body;
  assert.ok(b.length <= 3000);
});
test("row limits and SQL safety", () => {
  const ids = Array.from({ length: 80 }, (_, i) => `L${i}`).concat(["x'; DROP TABLE y;--"]);
  const q = listingsQuery(ids);
  assert.ok(q.params.length <= 20); assert.ok(q.params.length <= MAX_ROWS);
  assert.ok(!q.sql.includes("DROP")); assert.match(q.sql, /LIMIT 50/);
  assert.deepEqual(lastShownIds({ filters: {}, lastShown: [{ n: 1, id: "A1" }, { n: 2, id: "bad id;" }] }), ["A1"]);
  assert.equal(toListingRows([{ L_ListingID: "A1", L_Address: "1 X", L_City: "Y", L_Zip: "926180000", L_SystemPrice: 5 }], ["A1", "B"]).length, 1);
});
test("config: allowlist defaults to sender; missing creds means null", () => {
  assert.equal(readEmailConfig({}), null);
  assert.deepEqual(readEmailConfig({ EMAIL_USER: "A@x.com", EMAIL_PASSWORD: "p" })!.allowedRecipients, ["a@x.com"]);
});
test("router: email phrases go to email agent only", () => {
  assert.deepEqual(classify("approve 123456", { activeSearch: false }).agents, ["email"]);
  assert.deepEqual(classify("cancel email", { activeSearch: false }).agents, ["email"]);
  assert.deepEqual(classify("yes", { activeSearch: false, pendingEmail: true }).agents, ["email"]);
  assert.deepEqual(classify("email me the market report for Irvine", { activeSearch: true }).agents, ["email"]);
});
test("no sending code outside the approval path", () => {
  const src = readFileSync(new URL("../src/emailAgent.ts", import.meta.url), "utf8");
  assert.equal((src.match(/\.send\(/g) ?? []).length, 0);
  assert.ok(existsSync(new URL("../src/emailDrafts.ts", import.meta.url)));
});
