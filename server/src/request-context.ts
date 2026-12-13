// Who is acting right now, for every database write. The change recorder opens a context per request, the worker one per
// job and the operator one per operation; db.ts hands it to PostgreSQL, where a trigger writes every change of a
// configuration row with it (migrations/202612311600_accountability.sql). So no write depends on its code remembering to
// record it, and a change made without OpsX shows up as exactly that: a change nobody in OpsX made.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

export interface ActionContext {
  /** One id for everything one request, job run or operation changed. */
  request: string;
  actor: { id: string; username: string; role: string } | null;
  /** Where it came from: web, api, worker:<job>, operator, workflow, collector, migration. */
  origin: string;
  /** Audit entries written meanwhile. */
  audited: string[];
}

const current = new AsyncLocalStorage<ActionContext>();
let processOrigin = "api";
/** What this process is, for writes outside any request or job. */
export const setProcessOrigin = (origin: string): void => void (processOrigin = origin);

export const context = (): ActionContext | null => current.getStore() ?? null;
export function runAs<T>(origin: string, actor: ActionContext["actor"], work: () => T, request = randomUUID() as string): T {
  return current.run({ request, actor, origin, audited: [] }, work);
}

/** The same for work a person started and a process carries out: an operation, a connection being set up, a workflow run. */
export async function runFor<T>(origin: string, userId: string | null, id: string, work: () => Promise<T>): Promise<T> {
  const { one } = await import("./db"); // db.ts imports this file
  const u = userId ? await one<{ id: string; username: string; role: string }>("SELECT id, username, role FROM users WHERE id = $1", [userId]).catch(() => null) : null;
  return runAs(origin, u, work, id);
}

/** What PostgreSQL's trigger reads (setting opsx.ctx). */
export function dbContext(): string {
  const c = context();
  return JSON.stringify(c ? { r: c.request, u: c.actor?.id ?? null, a: c.actor?.username ?? null, p: c.actor?.role ?? null, o: c.origin } : { o: processOrigin });
}

/** The configuration tables whose every change is recorded. The same list as the triggers; activity/ingest.test.ts compares them. */
export const RECORDED_TABLES = [
  "aws_account_customers", "aws_accounts", "aws_billing", "aws_change_connections", "aws_customer_tag_rules", "backup_policies", "backup_repos", "backup_storage",
  "baseline_items", "change_requests", "change_settings", "clone_plans", "command_rules", "connections", "customer_indexes", "customers", "enrollments", "execution_bindings",
  "infra_templates", "integration_packages", "mail_oauth_apps", "maintenance_windows", "operation_policies", "operation_settings", "recovery_agents", "recovery_custom_paths", "recovery_keys",
  "recovery_plans", "recovery_schedules", "recovery_signatures", "recovery_stores", "secrets", "server_access_checks", "server_file_access", "servers", "spl_search_versions",
  "spl_searches", "splunk_config_access", "splunk_controls", "splunk_search_access", "topology_links", "topology_nodes", "user_customers", "user_mail_accounts", "user_oauth_apps", "users",
  "workflow_settings", "workflow_versions", "workflows",
] as const;
const WRITES = new RegExp(`\\b(?:INSERT\\s+INTO|UPDATE|DELETE\\s+FROM)\\s+(?:${RECORDED_TABLES.join("|")})\\b`, "i");
export const writesRecorded = (sql: string): boolean => WRITES.test(sql);
