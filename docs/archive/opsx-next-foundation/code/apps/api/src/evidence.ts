import { appendEvidence, type EvidenceIn, type Tx } from "@opsx/db";
import type { AuthContext } from "./auth/session";

// Every user action writes evidence in the same transaction as the change (AGENTS rule: authenticated user,
// role check, audit entry). tenantId null = the org-level chain.

type Event = Omit<EvidenceIn, "actorType" | "actorId" | "actorLabel">;

export function recordBy(tx: Tx, a: Pick<AuthContext, "user">, e: Event) {
  return appendEvidence(tx, { ...e, actorType: "user", actorId: a.user.id, actorLabel: a.user.email });
}

export function recordAs(tx: Tx, actor: { id: string | null; label: string }, e: Event) {
  return appendEvidence(tx, { ...e, actorType: "user", actorId: actor.id, actorLabel: actor.label });
}
