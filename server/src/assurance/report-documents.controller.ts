import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Query, Req } from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { allowedCustomers, CustomerScope } from "../auth/customer-scope";
import type { AuthedRequest } from "../auth/guard";
import { one, query } from "../db";
import { proofPublicKey, signProof, verifyProof } from "../security/proof-signing";
import { uuid } from "../validate";
import { canonical, fingerprint } from "./delivery";
import { checkDocument, cleanDocument, MAX_BYTES, type Audience } from "./report-clean";

// Reports generated from any page. The page sends what the engineer sees as a document of
// text, tables and chart data; the server decides what may be in it (report-clean.ts), numbers, signs and keeps it.
//  - POST documents/preview: the cleaned document, nothing stored (so a customer copy can be read before it is made);
//  - POST documents:         the same, stored, signed and written to the activity log;
//  - GET  documents[/:id]:   the Reports workspace's list, and one document with its verification.
// A report without a customer can hold several customers' data: a limited account may not make or open one.

type Input = Record<string, unknown> | undefined;
export interface StoredReport {
  id: string;
  number: number;
  created_at: Date;
  created_by: string | null;
  created_label: string;
  customer_id: string | null;
  audience: Audience;
  title: string;
  payload: string;
  fingerprint: string;
  signature: string;
  key_id: string;
}
export const reportRef = (r: { number: number }) => `RPT-${String(r.number).padStart(5, "0")}`;

/** A stored report this user may open: their own, or any of their customers' for a SOC lead or admin. */
export async function readableReport(req: AuthedRequest, id: string): Promise<StoredReport> {
  const r = await one<StoredReport>("SELECT * FROM report_documents WHERE id = $1", [uuid(id)]);
  const lead = req.auth.user.role === "admin" || req.auth.user.role === "soc_lead";
  const mine = !req.auth.customers || (!!r?.customer_id && req.auth.customers.has(r.customer_id));
  if (!r || !mine || (!lead && r.created_by !== req.auth.user.id)) throw new NotFoundException();
  return r;
}

async function prepare(req: AuthedRequest, b: Input) {
  const audience: Audience = b?.audience === "customer" ? "customer" : "internal";
  const customerId = b?.customerId ? uuid(String(b.customerId)) : null;
  if (audience === "customer" && !customerId) throw new BadRequestException("A customer copy needs one customer.");
  if (req.auth.customers && (!customerId || !req.auth.customers.has(customerId))) throw new ForbiddenException("Your account doesn't include this customer.");
  const customer = customerId ? await one<{ name: string }>("SELECT name FROM customers WHERE id = $1", [customerId]) : null;
  if (customerId && !customer) throw new NotFoundException();
  const input = checkDocument(b?.doc);
  if (Buffer.byteLength(JSON.stringify(input)) > MAX_BYTES) throw new BadRequestException("This report is too large. Filter the page, or export the table as CSV.");
  const allowed = allowedCustomers(req.auth);
  const [others, infra, staff] =
    audience === "customer"
      ? await Promise.all([
          query<{ name: string }>("SELECT name FROM customers WHERE id <> $1 AND ($2::uuid[] IS NULL OR id = ANY($2))", [customerId, allowed]),
          query<{ name: string }>(
            `SELECT name FROM servers WHERE customer_id IS DISTINCT FROM $1 UNION SELECT name FROM connections WHERE customer_id IS DISTINCT FROM $1
             UNION SELECT bucket FROM backup_storage`,
            [customerId],
          ),
          query<{ username: string; name: string }>("SELECT username, name FROM users"),
        ])
      : [[], [], []];
  const out = cleanDocument(input, {
    audience,
    customer: customer?.name ?? null,
    others: others.map((x) => x.name),
    infrastructure: infra.map((x) => x.name),
    staff: staff.map((x) => [x.username, x.name]),
  });
  return { ...out, audience, customerId, customer: customer?.name ?? null, page: typeof b?.page === "string" ? b.page.slice(0, 300) : null };
}

@Controller("reports/documents")
export class ReportDocumentsController {
  // The cleaned report without storing it, so a customer copy can be read first.
  @Post("preview")
  @CustomerScope("filtered")
  async preview(@Body() b: Input, @Req() req: AuthedRequest) {
    const { doc, removed, masked } = await prepare(req, b);
    return { doc, removed, masked };
  }

  // Store a report made from a page: cleaned, numbered, fingerprinted and signed.
  @Post()
  @CustomerScope("filtered")
  async create(@Body() b: Input, @Req() req: AuthedRequest) {
    const p = await prepare(req, b);
    const at = new Date();
    const title = String(p.doc.title ?? "Report");
    const doc = { ...p.doc, customer: p.customer, generatedAt: at.toISOString(), generatedBy: p.audience === "customer" ? null : req.auth.user.name };
    const payload = canonical(doc);
    const hash = fingerprint(doc);
    const s = signProof(payload);
    const row = (await one<{ id: string; number: number }>(
      `INSERT INTO report_documents (created_at, created_by, created_label, customer_id, audience, title, page, payload, fingerprint, signature, key_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id, number`,
      [at, req.auth.user.id, req.auth.user.name, p.customerId, p.audience, title, p.page, payload, hash, s.signature, s.keyId],
    ))!;
    await audit(
      req.auth.user,
      "report.generated",
      { type: "report", id: row.id },
      { name: `${reportRef(row)} ${title}`.slice(0, 200), audience: p.audience, customer_id: p.customerId, customer: p.customer, page: p.page, fingerprint: hash },
      clientIp(req),
    );
    return { id: row.id, ref: reportRef(row), fingerprint: hash, keyId: s.keyId, doc, removed: p.removed, masked: p.masked };
  }

  // Generated reports you may open, newest first.
  @Get()
  @CustomerScope("filtered")
  async list(@Query("customerId") customerRaw: string | undefined, @Req() req: AuthedRequest) {
    const lead = req.auth.user.role === "admin" || req.auth.user.role === "soc_lead";
    const rows = await query<StoredReport & { customer: string | null }>(
      `SELECT r.id, r.number, r.created_at, r.created_label, r.audience, r.title, r.customer_id, c.name AS customer
       FROM report_documents r LEFT JOIN customers c ON c.id = r.customer_id
       WHERE ($1::uuid[] IS NULL OR r.customer_id = ANY($1)) AND ($2::uuid IS NULL OR r.customer_id = $2) AND ($3 OR r.created_by = $4)
       ORDER BY r.created_at DESC LIMIT 50`,
      [allowedCustomers(req.auth), customerRaw ? uuid(customerRaw) : null, lead, req.auth.user.id],
    );
    return rows.map((r) => ({ id: r.id, ref: reportRef(r), at: r.created_at, by: r.created_label, audience: r.audience, title: r.title, customer: r.customer, customerId: r.customer_id }));
  }

  // One stored report with its verification (fingerprint and signature).
  @Get(":id")
  @CustomerScope("filtered")
  async read(@Param("id") id: string, @Req() req: AuthedRequest) {
    const r = await readableReport(req, id);
    const doc = JSON.parse(r.payload) as unknown;
    return {
      id: r.id,
      ref: reportRef(r),
      customerId: r.customer_id,
      fingerprint: r.fingerprint,
      keyId: r.key_id,
      intact: fingerprint(doc) === r.fingerprint,
      signatureValid: verifyProof(r.payload, r.signature),
      doc,
      // The signed file a customer or auditor checks without OpsX (same steps as a delivery proof).
      signed: { payload: r.payload, signature: r.signature, publicKey: proofPublicKey().pem },
    };
  }
}
