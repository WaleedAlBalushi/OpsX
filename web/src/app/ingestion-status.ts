// One customer's ingestion today, in one word, for the summary across customers (Part 5). Pure; ingestion-status.test.ts.
// No reading today, or only an old one, is unknown: never "within allowance". Already over stays over: that happened.

export type IngestionKey = "over" | "may_pass" | "watch" | "unknown" | "within";
export interface IngestionStatus {
  key: IngestionKey;
  tone: "bad" | "warn" | "unk" | "ok";
  word: string;
}
export function ingestionStatus(r: { usedMib: number | null; percent: number | null; allowedMib: number; condition: string; signal: string; projection: { value: number } | null }): IngestionStatus {
  if ((r.percent ?? 0) >= 100) return { key: "over", tone: "bad", word: "Over allowance" };
  if (r.usedMib === null) return { key: "unknown", tone: "unk", word: "Not measured today" };
  if (r.condition === "unknown") return { key: "unknown", tone: "unk", word: "No recent reading" };
  if (r.projection && r.projection.value > r.allowedMib) return { key: "may_pass", tone: "warn", word: "May pass today" };
  if ((r.percent ?? 0) >= 80) return { key: "watch", tone: "warn", word: "Close to allowance" };
  if (r.signal === "high") return { key: "watch", tone: "warn", word: "Unusually high" };
  if (r.signal === "low") return { key: "watch", tone: "warn", word: "Unusually low" };
  return { key: "within", tone: "ok", word: "Within allowance" };
}
export const INGESTION_ORDER: IngestionKey[] = ["over", "may_pass", "watch", "unknown", "within"];
