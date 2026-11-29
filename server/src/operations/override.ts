import { one } from "../db";
import { macroAccessOf, isMacroAction } from "../search-studio/splunk-macro";
import { configAccessOf } from "../splunk-config/channel";
import { isConfigAction } from "../splunk-config/change";
import { environmentOf } from "./catalog";
import { controlOf } from "./splunk-control";
import { targetRow } from "./store";

// Admin Override (ADR-0013): an admin authorizes their OWN operation, only in permitted non-production environments,
// never for critical risk, recorded as an override (not an approval). The database trigger checks the same rules.

/** Environments an admin may ever permit. Production is not one of them. */
export const OVERRIDABLE = ["staging", "test", "lab"] as const;

export async function overrideEnvironments(): Promise<string[]> {
  return (await one<{ e: string[] }>("SELECT override_environments AS e FROM operation_settings"))?.e ?? [];
}

/** One spelling per environment: prod/prd → production; unknown/empty → null. */
export function normalizeEnv(e: string | null | undefined): string | null {
  const v = (e ?? "").trim().toLowerCase();
  if (!v) return null;
  if (["prod", "prd", "production", "live"].includes(v)) return "production";
  if (["stage", "staging", "stg"].includes(v)) return "staging";
  return v;
}

export interface OverrideTarget {
  target_kind: "aws" | "splunk" | string;
  action: string;
  resource_id: string;
  resource_row: string | null;
}

/** The target's environment as OpsX knows it now (AWS tag, Splunk control set-up, Search studio access). */
export async function operationEnvironment(o: OverrideTarget): Promise<string | null> {
  if (o.target_kind === "splunk")
    return normalizeEnv(
      isMacroAction(o.action)
        ? (await macroAccessOf(o.resource_id))?.environment
        : isConfigAction(o.action)
          ? (await configAccessOf(o.resource_id))?.environment
          : (await controlOf(o.resource_id))?.environment,
    );
  const t = o.resource_row ? await targetRow(o.resource_row) : null;
  return normalizeEnv(t ? environmentOf(t.tags) : null);
}

export interface OverrideCase {
  role: string;
  userId: string;
  requestedBy: string;
  status: string;
  risk: string;
  environment: string | null;
  allowed: string[];
}

/** Why an Admin Override isn't possible here (null = it is). */
export function overrideProblem(c: OverrideCase): string | null {
  if (c.role !== "admin") return "Only an admin can use Admin Override.";
  if (c.requestedBy !== c.userId) return "Admin Override is only for your own request. For someone else's, approve or reject it.";
  if (c.status !== "pending_approval") return "This operation isn't waiting for a decision.";
  if (c.risk === "critical") return "Critical operations always need two independent approvers with MFA.";
  if (!c.environment) return "OpsX doesn't know this target's environment, so it needs an independent approver. (AWS: tag it Environment=lab.)";
  if (c.environment === "production") return "Production operations always need an independent approver.";
  if (!c.allowed.includes(c.environment))
    return `Admin Override is permitted only in ${c.allowed.length ? c.allowed.join(", ") : "no environment"}; this target is ${c.environment}.`;
  return null;
}

export const MIN_REASON = 10;
