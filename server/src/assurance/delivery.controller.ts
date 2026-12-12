import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { one, query } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import {
  deliveryCountsSpl,
  deliveryDelaySpl,
  deliverySpl,
  readDelivery,
  readDeliveryCounts,
  readDeliveryDelay,
  SourceField,
} from "../connectors/splunk-reads";
import { oneOf, req as reqText, uuid } from "../validate";
import { splitSource } from "./baseline";
import { loadSplunkTarget } from "./discovery";
import {
  proofPublicKey,
  signProof,
  verifyProof,
} from "../security/proof-signing";
import {
  bucketMinutes,
  canonical,
  findGaps,
  fingerprint,
  keptFrom,
  latePeriods,
  MAX_WINDOW_DAYS,
  verdict,
} from "./delivery";

// Telemetry · Delivery check. Primary question: "Did we receive X between T1 and T2, and what proves it?"
// Read-only searches on the customer's own Splunk; every answer is stored as proof with its fingerprint and audited.

const KINDS = ["index", "host", "sourcetype"] as const;
type Kind = (typeof KINDS)[number];
const FACT: Record<Kind, string> = {
  index: "index_activity",
  host: "host_activity",
  sourcetype: "sourcetype_activity",
};
const ITEM: Record<Kind, string> = {
  index: "telemetry_index",
  host: "telemetry_host",
  sourcetype: "telemetry_sourcetype",
};

function when(value: unknown, key: string): Date {
  const d = typeof value === "string" ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime()))
    throw new BadRequestException(`${key} must be a date and time (ISO 8601).`);
  return d;
}

const fmt = (ms: number, tz: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(ms);

@Controller()
export class DeliveryController {
  // What can be checked for a customer: the indexes, hosts and log types its own Splunk reported to discovery.
  @Get("delivery/sources")
  async sources(@Query("customerId") customerId: string) {
    const c = await one<{ id: string; name: string; timezone: string }>(
      "SELECT id, name, timezone FROM customers WHERE id = $1",
      [uuid(customerId ?? "")],
    );
    if (!c) throw new NotFoundException();
    const rows = await query<{
      kind: string;
      subject: string;
      connection: string;
    }>(
      `SELECT f.kind, f.subject, k.name AS connection FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
       WHERE k.customer_id = $1 AND f.kind = ANY($2) ORDER BY f.kind, lower(f.subject)`,
      [c.id, Object.values(FACT)],
    );
    return {
      customer: c,
      sources: rows.map((r) => ({
        kind: (Object.keys(FACT) as Kind[]).find((k) => FACT[k] === r.kind)!,
        subject: r.subject,
        connection: r.connection,
      })),
    };
  }

  // The delivery checks made so far, newest first.
  @Get("delivery")
  list(@Query("customerId") customerId?: string) {
    return query(
      `SELECT d.id, d.number, d.kind, d.subject, d.window_from, d.window_to, d.fingerprint, d.created_at,
         d.result->>'verdict' AS verdict, c.name AS customer_name, d.customer_id, u.name AS created_by
       FROM delivery_checks d JOIN customers c ON c.id = d.customer_id LEFT JOIN users u ON u.id = d.created_by
       WHERE ($1::uuid IS NULL OR d.customer_id = $1) ORDER BY d.created_at DESC LIMIT 20`,
      [customerId ? uuid(customerId) : null],
    );
  }

  // The public key that verifies OpsX's signed proofs (give it to a customer or auditor once).
  @Get("delivery/public-key")
  publicKey() {
    return proofPublicKey();
  }

  // A stored proof, with its fingerprint and signature checked again: "intact" is false if the stored answer changed;
  // "signatureValid" is false if the answer or its fingerprint was changed by someone without the signing key.
  @Get("delivery/:id")
  async proof(@Param("id") id: string) {
    const d = await one<{
      id: string;
      number: number;
      result: Record<string, unknown>;
      fingerprint: string;
      created_at: string;
      created_by: string | null;
      signature: string | null;
      key_id: string | null;
    }>(
      `SELECT d.id, d.number, d.result, d.fingerprint, d.created_at, u.name AS created_by, d.signature, d.key_id
       FROM delivery_checks d LEFT JOIN users u ON u.id = d.created_by WHERE d.id = $1`,
      [uuid(id)],
    );
    if (!d) throw new NotFoundException();
    // The exact bytes that were fingerprinted and signed, so anyone can verify them outside OpsX.
    const payload = canonical(d.result);
    return {
      ...d,
      payload,
      intact: fingerprint(d.result) === d.fingerprint,
      signatureValid: d.signature ? verifyProof(payload, d.signature) : null,
    };
  }

  // Ask the customer's Splunk whether a source's events arrived in a time window. The answer is fingerprinted, signed
  // and kept.
  @Post("delivery")
  @Roles("admin", "soc_lead", "engineer")
  async check(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const customerId = uuid(reqText(body, "customerId", 36));
    const kind = oneOf(body, "kind", KINDS as unknown as Kind[]);
    const subject = reqText(body, "subject", 281);
    const from = when(body?.from, "from");
    const to = when(body?.to, "to");
    const now = Date.now();
    if (to.getTime() <= from.getTime())
      throw new BadRequestException("The end must be after the start.");
    if (to.getTime() > now + 5 * 60_000)
      throw new BadRequestException("The end cannot be in the future.");
    if (to.getTime() - from.getTime() > MAX_WINDOW_DAYS * 86_400_000)
      throw new BadRequestException(
        `A check covers at most ${MAX_WINDOW_DAYS} days.`,
      );
    const customer = await one<{ id: string; name: string; timezone: string }>(
      "SELECT id, name, timezone FROM customers WHERE id = $1",
      [customerId],
    );
    if (!customer) throw new NotFoundException();
    // Only a source discovery saw on this customer's own Splunk: nothing typed reaches a search unchecked.
    const fact = await one<{
      connection_id: string;
      typical: number | null;
    }>(
      `SELECT f.connection_id, (f.value->>'typicalGapSeconds')::float8 AS typical
       FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
       WHERE k.customer_id = $1 AND f.kind = $2 AND f.subject = $3 ORDER BY f.observed_at DESC LIMIT 1`,
      [customerId, FACT[kind], subject],
    );
    if (!fact)
      throw new BadRequestException(
        "Choose a source from the list (one this customer's Splunk reported).",
      );
    const conn = await loadSplunkTarget(fact.connection_id);
    if (!conn)
      throw new BadRequestException(
        "The customer's Splunk connection is not usable.",
      );
    const index = kind === "index" ? subject : splitSource(subject).index;
    const filter =
      kind === "index"
        ? null
        : { field: kind as SourceField, value: splitSource(subject).value };
    const step = bucketMinutes(from.getTime(), to.getTime());
    const [buckets, delay, counts] = await Promise.all([
      readDelivery(conn.target, index, filter, from, to, step),
      readDeliveryDelay(conn.target, index, filter, from, to),
      readDeliveryCounts(conn.target, index, filter, from, to),
    ]);
    if (!buckets.ok)
      throw new BadRequestException(
        `Could not search ${conn.name} (${buckets.kind.replace("_", " ")}): ${buckets.detail}`,
      );
    const config = await one<{
      retention: number | null;
      oldest: string | null;
    }>(
      `SELECT (value->>'retentionDays')::float8 AS retention, value->>'oldestEvent' AS oldest
       FROM discovered_facts WHERE connection_id = $1 AND kind = 'index_config' AND subject = $2`,
      [fact.connection_id, index],
    );
    const kept = keptFrom({
      nowMs: now,
      retentionDays: config?.retention ?? null,
      oldestEvent: config?.oldest ?? null,
    });
    const notKept = kept !== null && kept > from.getTime() ? kept : null;
    const g = findGaps({
      buckets: buckets.value,
      fromMs: from.getTime(),
      toMs: to.getTime(),
      stepMinutes: step,
      typicalGapSeconds: fact.typical,
      dataFromMs: notKept,
    });
    // Late: later than the source's own Late threshold (2 × its usual gap, at least 5 min).
    const late = latePeriods({
      buckets: buckets.value,
      stepMinutes: step,
      lateMinutes: g.minGapMinutes,
    });
    const withEvents = buckets.value
      .filter((b) => b.count > 0)
      .sort((a, b) => a.start.getTime() - b.start.getTime());
    const events = withEvents.reduce((n, b) => n + b.count, 0);
    // What OpsX itself recorded for this source during the window.
    const results = await query<{ condition: string; n: number }>(
      `SELECT r.condition::text AS condition, count(*)::int AS n FROM assurance_results r
       JOIN baseline_items b ON b.id = r.baseline_item_id
       WHERE b.customer_id = $1 AND b.kind = $2 AND b.subject = $3 AND r.evaluated_at BETWEEN $4 AND $5
       GROUP BY 1`,
      [customerId, ITEM[kind], subject, from, to],
    );
    const issues = await query<{
      id: string;
      title: string;
      condition: string;
      opened_at: string;
      closed_at: string | null;
      situation_id: string | null;
    }>(
      `SELECT i.id, i.title, i.condition::text AS condition, i.opened_at, i.closed_at, i.situation_id FROM issues i
       JOIN baseline_items b ON b.id = i.baseline_item_id
       WHERE b.customer_id = $1 AND (b.subject = $2 OR b.subject = $5) AND b.kind LIKE 'telemetry\\_%'
         AND i.opened_at <= $4 AND (i.closed_at IS NULL OR i.closed_at >= $3)
       ORDER BY i.opened_at LIMIT 20`,
      [customerId, subject, from, to, index],
    );
    const tz = customer.timezone;
    const what =
      kind === "index"
        ? `index ${subject}`
        : `${kind === "host" ? "host" : "log type"} ${splitSource(subject).value} (index ${index})`;
    const windowText = `between ${fmt(from.getTime(), tz)} and ${fmt(to.getTime(), tz)} (${tz})`;
    const result = {
      request: {
        customer: customer.name,
        kind,
        subject,
        from: from.toISOString(),
        to: to.toISOString(),
        timeZone: tz,
      },
      server: conn.name,
      queries: [
        deliverySpl(index, filter, step),
        ...Object.values(
          deliveryCountsSpl(
            index,
            filter,
            Math.floor(from.getTime() / 1000),
            Math.ceil(to.getTime() / 1000),
          ),
        ),
        deliveryDelaySpl(index, filter),
      ],
      ranAt: new Date(now).toISOString(),
      ranBy: req.auth.user.username,
      verdict: verdict({
        what,
        events,
        received: counts.ok ? counts.value.received : null,
        arrivedAfter: counts.ok ? counts.value.after : null,
        late,
        gaps: g.gaps,
        notKeptBefore: notKept ? fmt(notKept, tz) : null,
        windowText,
      }),
      events,
      firstEvent: withEvents[0]?.start.toISOString() ?? null,
      lastEvent: withEvents.at(-1)?.start.toISOString() ?? null,
      stepMinutes: step,
      buckets: buckets.value.map((b) => ({
        start: b.start.toISOString(),
        count: b.count,
        arrived: b.arrived?.toISOString() ?? null,
      })),
      // Two times: events that happened in the window, and what Splunk received (indexed) in it.
      received: counts.ok ? counts.value.received : null,
      arrivedAfter: counts.ok ? counts.value.after : null,
      countsError: counts.ok
        ? null
        : `${counts.kind.replace("_", " ")}: ${counts.detail}`,
      late,
      gaps: g.gaps,
      gapMinutes: g.gapMinutes,
      minGapMinutes: g.minGapMinutes,
      notKeptBefore: notKept ? new Date(notKept).toISOString() : null,
      delay: delay.ok
        ? delay.value
        : { error: `${delay.kind.replace("_", " ")}: ${delay.detail}` },
      opsx: { results, issues },
    };
    const hash = fingerprint(result);
    const payload = canonical(result);
    const signed = signProof(payload);
    const row = await one<{ id: string; number: number }>(
      `INSERT INTO delivery_checks (customer_id, connection_id, kind, subject, window_from, window_to, result, fingerprint,
         created_by, signature, key_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id, number`,
      [
        customerId,
        fact.connection_id,
        kind,
        subject,
        from,
        to,
        JSON.stringify(result),
        hash,
        req.auth.user.id,
        signed.signature,
        signed.keyId,
      ],
    );
    await audit(
      req.auth.user,
      "delivery.checked",
      { type: "delivery_check", id: row!.id },
      {
        customer: customer.name,
        kind,
        subject,
        from: from.toISOString(),
        to: to.toISOString(),
        events,
        fingerprint: hash,
      },
      clientIp(req),
    );
    return {
      id: row!.id,
      number: row!.number,
      fingerprint: hash,
      intact: true,
      payload,
      signature: signed.signature,
      key_id: signed.keyId,
      signatureValid: true,
      result,
    };
  }
}
