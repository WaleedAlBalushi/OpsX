import { one, query } from "../db";
import {
  readLastEvent,
  readMonitorRecords,
  readNativeUsageMib,
} from "../connectors/splunk-reads";
import { BASELINE_KINDS, BaselineKind } from "./baseline";
import { CheckResult, evaluateAllowance, evaluateSilence } from "./checks";
import { loadSplunkTarget } from "./discovery";

// Runs every approved, evaluated baseline item against fresh evidence and stores the result.

interface Item {
  id: string;
  customer_id: string;
  kind: BaselineKind;
  subject: string;
  value: number;
}

function notConfigured(kind: BaselineKind, explanation: string): CheckResult {
  return {
    condition: "unknown",
    evidence: "not_configured",
    expected: BASELINE_KINDS[kind].label,
    actual: null,
    explanation,
    sourceTime: null,
    detail: {},
  };
}

async function connectionWith(
  factKinds: string[],
  subject: string,
  customerId?: string,
): Promise<string | null> {
  const row = await one<{ id: string }>(
    `SELECT f.connection_id AS id FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
     WHERE f.kind = ANY($1) AND f.subject = $2 AND ($3::uuid IS NULL OR k.customer_id = $3)
     ORDER BY f.observed_at DESC LIMIT 1`,
    [factKinds, subject, customerId ?? null],
  );
  return row?.id ?? null;
}

async function evaluateAllowanceItem(
  item: Item,
  now: Date,
): Promise<CheckResult> {
  const monitorId = await connectionWith(["monitor_record"], item.subject);
  const monitor = monitorId ? await loadSplunkTarget(monitorId) : null;
  if (!monitor)
    return notConfigured(
      item.kind,
      "No connection provides central-monitor records for this index. Run discovery.",
    );
  const r = await readMonitorRecords(monitor.target, item.subject);
  const record = r.ok ? (r.value[0] ?? null) : null;

  let native: { mib: number } | { error: string } | null = null;
  if (record && record.collectionStatus === "AVAILABLE") {
    const ownId = await connectionWith(
      ["index_activity", "index_config"],
      item.subject,
      item.customer_id,
    );
    const own = ownId ? await loadSplunkTarget(ownId) : null;
    if (own) {
      const dayStart = new Date(
        `${record.time.toISOString().slice(0, 10)}T00:00:00Z`,
      );
      const n = await readNativeUsageMib(
        own.target,
        item.subject,
        dayStart,
        record.time,
      );
      native = n.ok
        ? { mib: n.value }
        : { error: `${n.kind.replace("_", " ")} on ${own.name}` };
    }
  }
  return evaluateAllowance({
    approvedMib: item.value,
    record,
    recordError: r.ok
      ? undefined
      : `${r.kind.replace("_", " ")} on ${monitor.name}`,
    native,
    now,
  });
}

async function evaluateSilenceItem(
  item: Item,
  now: Date,
): Promise<CheckResult> {
  const id = await connectionWith(
    ["index_activity"],
    item.subject,
    item.customer_id,
  );
  const conn = id ? await loadSplunkTarget(id) : null;
  if (!conn)
    return notConfigured(
      item.kind,
      "No connection of this customer has this index. Run discovery.",
    );
  const r = await readLastEvent(conn.target, item.subject);
  return evaluateSilence({
    index: item.subject,
    maxSilenceMinutes: item.value,
    lastEvent: r.ok ? r.value : null,
    error: r.ok ? undefined : `${r.kind.replace("_", " ")} on ${conn.name}`,
    now,
  });
}

export async function runChecks(now = new Date()): Promise<number> {
  const evaluated = (Object.keys(BASELINE_KINDS) as BaselineKind[]).filter(
    (k) => BASELINE_KINDS[k].evaluated,
  );
  const items = await query<Item>(
    `SELECT b.id, b.customer_id, b.kind, b.subject, b.expected_value::float8 AS value
     FROM baseline_items b JOIN customers c ON c.id = b.customer_id
     WHERE b.status = 'approved' AND c.status <> 'paused' AND b.kind = ANY($1)`,
    [evaluated],
  );
  for (const item of items) {
    let result: CheckResult;
    try {
      result =
        item.kind === "ingestion_allowance"
          ? await evaluateAllowanceItem(item, now)
          : await evaluateSilenceItem(item, now);
    } catch (e) {
      // One item failing never stops the others; its result says why it is not known.
      result = {
        condition: "unknown",
        evidence: "integration_failed",
        expected: BASELINE_KINDS[item.kind].label,
        actual: null,
        explanation: `The check could not run: ${(e as Error).message}`,
        sourceTime: null,
        detail: {},
      };
    }
    await query(
      `INSERT INTO assurance_results (baseline_item_id, customer_id, condition, evidence, expected, actual, explanation, detail, source_time, evaluated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        item.id,
        item.customer_id,
        result.condition,
        result.evidence,
        result.expected,
        result.actual,
        result.explanation,
        JSON.stringify(result.detail),
        result.sourceTime,
        now,
      ],
    );
  }
  return items.length;
}
