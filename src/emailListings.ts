// Loads the listings from the user's last search, for the "email me these listings" draft.
// Rows are capped (never more than MAX_ROWS) and every value from the database is a bound parameter.
import { MAX_EMAIL_LISTINGS, type ListingRow } from "./emailAgent.ts";

export const MAX_ROWS = 50; // the handbook's per-query ceiling; the email itself uses far fewer

const ID_OK = /^[A-Za-z0-9_-]{1,30}$/;

/** Find lastShown ([{n, id}, ...]) wherever the session store keeps it, without depending on its exact file layout. */
export function lastShownIds(sessionJson: unknown): string[] {
  const seen = new Set<unknown>();
  const find = (v: unknown): unknown => {
    if (!v || typeof v !== "object" || seen.has(v)) return undefined;
    seen.add(v);
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.lastShown)) return o.lastShown;
    for (const k of Object.keys(o)) {
      const r = find(o[k]);
      if (r) return r;
    }
    return undefined;
  };
  const arr = find(sessionJson);
  if (!Array.isArray(arr)) return [];
  const ids: string[] = [];
  for (const e of arr as { n?: number; id?: unknown }[]) {
    const id = String(e?.id ?? "");
    if (ID_OK.test(id) && !ids.includes(id)) ids.push(id);
  }
  return ids.slice(0, MAX_EMAIL_LISTINGS);
}

export function listingsQuery(ids: string[]): { sql: string; params: string[] } {
  const safe = ids.filter((i) => ID_OK.test(i)).slice(0, MAX_EMAIL_LISTINGS);
  return {
    sql:
      `SELECT L_ListingID, L_Address, L_City, L_Zip, L_SystemPrice, L_Keyword2, LM_Dec_3, LM_Int2_3, L_Type_ ` +
      `FROM rets_property WHERE L_Status = 'Active' AND L_ListingID IN (${safe.map(() => "?").join(", ") || "NULL"}) LIMIT ${MAX_ROWS}`,
    params: safe,
  };
}

const num = (v: unknown): number | null => {
  const n = Number(v);
  return v != null && v !== "" && Number.isFinite(n) && n > 0 ? n : null;
};

/** Rows come back in any order; restore the order the user saw them in. */
export function toListingRows(dbRows: Record<string, unknown>[], orderedIds: string[]): ListingRow[] {
  const byId = new Map(dbRows.map((r) => [String(r.L_ListingID), r]));
  const out: ListingRow[] = [];
  for (const id of orderedIds) {
    const r = byId.get(id);
    if (!r) continue;
    out.push({
      id,
      address: String(r.L_Address ?? "").trim(),
      city: String(r.L_City ?? "").trim(),
      zip: String(r.L_Zip ?? "").slice(0, 5),
      price: Number(r.L_SystemPrice) || 0,
      beds: num(r.L_Keyword2),
      baths: num(r.LM_Dec_3),
      sqft: num(r.LM_Int2_3),
      type: String(r.L_Type_ ?? "").trim(),
    });
  }
  return out.slice(0, MAX_EMAIL_LISTINGS);
}
