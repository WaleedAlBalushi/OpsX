import {
  BadRequestException,
  Body,
  Controller,
  Delete,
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
import { text, uuid } from "../validate";
import { customerFor, matchRules, type TagRule } from "./tag-rules";

// Customer tag rules: an admin approves "AWS tag key = value → OpsX customer". Read-only towards AWS.
// Owner page: Global Accounts & Regions › Accounts & access › Customer tag rules; used by AWS issues, Resource 360°,
// reports and the customer page.

interface Res {
  id: string;
  account_id: string;
  region: string;
  type: string;
  resource_id: string;
  name: string | null;
  tags: Record<string, string> | null;
}
const loadResources = () =>
  query<Res>(
    "SELECT id, account_id, region, type, resource_id, name, tags FROM aws_resources WHERE gone_at IS NULL AND tags <> '{}'::jsonb LIMIT 60000",
  );
const loadRules = () =>
  query<
    TagRule & {
      account: string | null;
      approved_at: string;
      approved_by: string | null;
    }
  >(
    `SELECT r.id, r.account_id, r.tag_key, r.tag_value, r.customer_id, c.name AS customer, k.name AS account, r.approved_at,
       u.username AS approved_by
     FROM aws_customer_tag_rules r JOIN customers c ON c.id = r.customer_id
     LEFT JOIN aws_accounts a ON a.id = r.account_id LEFT JOIN connections k ON k.id = a.connection_id
     LEFT JOIN users u ON u.id = r.approved_by ORDER BY lower(r.tag_key), r.tag_value`,
  );

function ruleInput(body: Record<string, unknown>) {
  const tagKey = text(body, "tagKey", { max: 128 })!;
  const raw = body?.tagValue;
  if (typeof raw !== "string" || raw.length > 256)
    throw new BadRequestException(
      "tagValue must be text (up to 256 characters).",
    );
  const accountId =
    typeof body?.accountId === "string" && body.accountId
      ? uuid(body.accountId)
      : null;
  return { tagKey, tagValue: raw, accountId };
}

@Controller("aws")
export class AwsTagRulesController {
  // Every rule with how many discovered resources it matches, and resources two rules give to different customers.
  @Get("tag-rules")
  async list() {
    const rules = await loadRules();
    const res = await loadResources();
    const conflicts = res
      .map((r) => ({ r, c: customerFor(r, rules, []) }))
      .filter((x) => x.c.how === "conflict")
      .slice(0, 50)
      .map((x) => ({
        row: x.r.id,
        name: x.r.name || x.r.resource_id,
        type: x.r.type,
        customers: [
          ...new Set(
            x.c.rules.map(
              (y) => (y as { customer?: string }).customer ?? y.customer_id,
            ),
          ),
        ],
      }));
    return {
      rules: rules.map((x) => ({
        ...x,
        matches: res.filter((r) => matchRules(r, [x]).length).length,
      })),
      conflicts,
    };
  }

  // Tag keys and values seen on discovered resources, to choose a rule from what AWS actually has.
  @Get("tags")
  async tags(@Query("accountId") accountId?: string) {
    return query<{ key: string; value: string; n: number }>(
      `SELECT t.key, t.value, count(*)::int AS n FROM aws_resources r, jsonb_each_text(r.tags) t
       WHERE r.gone_at IS NULL AND ($1::uuid IS NULL OR r.account_id = $1) AND t.key NOT LIKE 'aws:%'
       GROUP BY 1, 2 ORDER BY 1, 3 DESC LIMIT 500`,
      [accountId ? uuid(accountId) : null],
    );
  }

  // What a rule would match, before an admin saves it.
  @Post("tag-rules/preview")
  async preview(@Body() body: Record<string, unknown>) {
    const { tagKey, tagValue, accountId } = ruleInput(body);
    const rule: TagRule = {
      id: "new",
      account_id: accountId,
      tag_key: tagKey,
      tag_value: tagValue,
      customer_id: "new",
    };
    const hits = (await loadResources()).filter(
      (r) => matchRules(r, [rule]).length,
    );
    return {
      matches: hits.length,
      sample: hits
        .slice(0, 25)
        .map((r) => ({
          row: r.id,
          type: r.type,
          id: r.resource_id,
          name: r.name,
          region: r.region,
        })),
    };
  }

  // Add a rule: resources with this tag belong to this customer. An admin decides it, so it counts at once.
  @Post("tag-rules")
  @Roles("admin")
  async create(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const { tagKey, tagValue, accountId } = ruleInput(body);
    const customerId = uuid(text(body, "customerId", { max: 64 })!);
    if (!(await one("SELECT 1 FROM customers WHERE id = $1", [customerId])))
      throw new BadRequestException("Unknown customer.");
    if (
      accountId &&
      !(await one("SELECT 1 FROM aws_accounts WHERE id = $1", [accountId]))
    )
      throw new BadRequestException("Unknown AWS account.");
    const r = await one<{ id: string }>(
      `INSERT INTO aws_customer_tag_rules (account_id, tag_key, tag_value, customer_id, approved_by) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT DO NOTHING RETURNING id`,
      [accountId, tagKey, tagValue, customerId, req.auth.user.id],
    );
    if (!r)
      throw new BadRequestException("A rule for this tag already exists.");
    await audit(
      req.auth.user,
      "aws_tag_rule.approved",
      { type: "aws_tag_rule", id: r.id },
      { tagKey, tagValue, customerId, accountId },
      clientIp(req),
    );
    return r;
  }

  // Remove a tag rule.
  @Delete("tag-rules/:id")
  @Roles("admin")
  async remove(@Param("id") id: string, @Req() req: AuthedRequest) {
    const r = await one<{ id: string; tag_key: string; tag_value: string }>(
      "DELETE FROM aws_customer_tag_rules WHERE id = $1 RETURNING id, tag_key, tag_value",
      [uuid(id)],
    );
    if (!r) throw new NotFoundException();
    await audit(
      req.auth.user,
      "aws_tag_rule.removed",
      { type: "aws_tag_rule", id: r.id },
      { tagKey: r.tag_key, tagValue: r.tag_value },
      clientIp(req),
    );
    return { ok: true };
  }

  // A customer's AWS resources: by tag rule, plus the accounts assigned to the customer as a whole.
  @Get("customers/:customerId/resources")
  async forCustomer(@Param("customerId") customerId: string) {
    const cid = uuid(customerId);
    const rules = await loadRules();
    const accounts = await query<{
      id: string;
      name: string;
      customers: string[];
    }>(
      `SELECT a.id, k.name, COALESCE(array_agg(ac.customer_id::text) FILTER (WHERE ac.customer_id IS NOT NULL), '{}') AS customers
       FROM aws_accounts a JOIN connections k ON k.id = a.connection_id LEFT JOIN aws_account_customers ac ON ac.account_id = a.id GROUP BY a.id, k.name`,
    );
    const res = await loadResources();
    const byTag = res
      .map((r) => ({
        r,
        c: customerFor(
          r,
          rules,
          accounts.find((a) => a.id === r.account_id)?.customers ?? [],
        ),
      }))
      .filter((x) => x.c.how === "tag_rule" && x.c.customerId === cid)
      .slice(0, 500)
      .map((x) => ({
        row: x.r.id,
        type: x.r.type,
        id: x.r.resource_id,
        name: x.r.name,
        region: x.r.region,
        rule: `${x.c.rules[0]!.tag_key} = ${x.c.rules[0]!.tag_value}`,
      }));
    return {
      accounts: accounts
        .filter((a) => a.customers.includes(cid))
        .map((a) => ({
          id: a.id,
          name: a.name,
          shared: a.customers.length > 1,
        })),
      byTag,
      rules: rules
        .filter((r) => r.customer_id === cid)
        .map((r) => ({
          id: r.id,
          tag: `${r.tag_key} = ${r.tag_value}`,
          account: r.account,
        })),
    };
  }
}
