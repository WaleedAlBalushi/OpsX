
// R3 Known Problem Matching: "Seen before" (past verified situations with a confirmed cause) and the confirmed-cause
// form (whose side, which cause, what was done). SOC engineering owns what reaches us and our side; the customer owns
// its devices. Owner APIs: situation analysis (seenBefore), POST /api/situations/:id/cause.

export type CauseSide = "customer" | "ours" | "undetermined";
export interface CauseOption {
  cause: string;
  side: CauseSide;
}
export interface KnownMatch {
  situationId: string;
  title: string;
  closedAt: string;
  minutes: number;
  cause: string;
  side: CauseSide;
  note: string | null;
  strength: "strong" | "possible";
  why: string;
}
export interface SeenBeforeData {
  matches: KnownMatch[];
  repeats: number;
}

export const SIDE_LABEL: Record<CauseSide, string> = {
  customer: "Customer side",
  ours: "Our side",
  undetermined: "Side not determined",
};

