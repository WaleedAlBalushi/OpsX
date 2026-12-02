import { Controller, Get } from "@nestjs/common";
import { Roles } from "../auth/guard";
import { query } from "../db";

// Infrastructure › Cloud (ADR-0020): which cloud providers OpsX can manage, what each supports, and their accounts.
// AWS is the only one built. The others are named so the page can say "not available yet"; they have no accounts, no
// pages and no numbers. A shared resource model waits for a second provider with real data.

export type CloudCapability = "inventory" | "topology" | "security" | "cost" | "identity" | "operations" | "recovery";
export interface CloudProvider {
  id: "aws" | "azure" | "gcp";
  label: string;
  available: boolean;
  home: string | null;
  /** Capability → the page that answers it. Missing = this provider doesn't support it in OpsX. */
  capabilities: Partial<Record<CloudCapability, string>>;
}

export const PROVIDERS: CloudProvider[] = [
  {
    id: "aws", label: "Amazon Web Services", available: true, home: "/aws",
    capabilities: { inventory: "/aws/explore", topology: "/aws/explore?view=map", security: "/aws/security", cost: "/aws/cost", identity: "/aws/security?view=identities", operations: "/aws/operations", recovery: "/aws/recovery" },
  },
  { id: "azure", label: "Microsoft Azure", available: false, home: null, capabilities: {} },
  { id: "gcp", label: "Google Cloud", available: false, home: null, capabilities: {} },
];

@Controller("cloud")
@Roles("viewer", "engineer", "soc_lead", "admin")
export class CloudController {
  @Get("providers")
  async providers() {
    return { providers: PROVIDERS };
  }

  @Get("accounts")
  async list() {
    const links = await query<{ account_id: string; customer_id: string }>("SELECT account_id, customer_id FROM aws_account_customers");
    const rows = await query<{ id: string; name: string; external_id: string | null; status: string | null }>(
      "SELECT a.id, k.name, COALESCE(a.account_id, a.expected_account_id) AS external_id, k.status FROM aws_accounts a JOIN connections k ON k.id = a.connection_id ORDER BY a.created_at",
    );
    return {
      accounts: rows.map((a) => ({
        id: a.id, provider: "aws" as const, name: a.name, externalId: a.external_id,
        customerIds: links.filter((l) => l.account_id === a.id).map((l) => l.customer_id), state: a.status ?? "not_tested",
      })),
    };
  }
}
