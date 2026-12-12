// R3 Known Problem Matching: past situations, verified recovered with a confirmed cause, that look like the current
// one. Explicit rules only, same customer only (a shared Splunk: same Splunk). A match is a hint — "seen before, not
// proof it is the same cause". Pure — no I/O; correlate.ts loads the past cases once per cycle. Tested.

export type CauseSide = "customer" | "ours" | "undetermined";

// Confirmed causes, by whose side they are. SOC engineering owns what reaches us and our side; the customer owns
// its devices, their configuration, its network and its planned work.
export const CAUSE_LIST: Array<{ cause: string; side: CauseSide }> = [
  { cause: "Customer device or agent stopped sending", side: "customer" },
  {
    cause: "Customer configuration change (logging profile, policy)",
    side: "customer",
  },
  { cause: "Customer network or connectivity", side: "customer" },
  { cause: "Customer planned work", side: "customer" },
  { cause: "Our collector or forwarder", side: "ours" },
  { cause: "Network or transport to us", side: "ours" },
  { cause: "Splunk configuration, parsing or add-on", side: "ours" },
  { cause: "Splunk resources (disk, queues, licence)", side: "ours" },
  { cause: "Scheduled search changed or failing", side: "ours" },
  { cause: "Monitoring itself (OpsX or a wrong expectation)", side: "ours" },
  { cause: "Volume change (new or noisy source)", side: "undetermined" },
  { cause: "Other", side: "undetermined" },
];
export const sideOf = (cause: string): CauseSide =>
  CAUSE_LIST.find((c) => c.cause === cause)?.side ?? "undetermined";
export const SIDE_LABEL: Record<CauseSide, string> = {
  customer: "customer side",
  ours: "our side",
  undetermined: "side not determined",
};

export interface CaseMember {
  kind: string | null;
  subject: string | null;
}
export interface PastCase {
  id: string;
  title: string;
  customerId: string | null;
  connectionId: string | null;
  level: string | null;
  scheduler: boolean;
  members: CaseMember[];
  openedAt: Date;
  closedAt: Date;
  cause: string;
  side: CauseSide;
  note: string | null;
}
export interface Current {
  id: string | null;
  customerId: string | null;
  connectionId: string | null;
  level: string;
  scheduler: boolean;
  members: CaseMember[];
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

export const KNOWN_DAYS = 180;
const SERVER_LEVELS = ["opsx", "access", "server", "forwarder"];

// "opsx_lab/fw01|pan:traffic" → "fw01 · pan:traffic"; "search/Brute force" → "Brute force".
export function subjectText(m: CaseMember): string {
  if (!m.subject) return m.kind ?? "Splunk";
  const value = m.subject.slice(m.subject.indexOf("/") + 1);
  return m.kind === "telemetry_logtype"
    ? value.replace("|", " · ")
    : m.kind === "telemetry_index"
      ? m.subject
      : value;
}
const logType = (m: CaseMember) =>
  m.kind === "telemetry_logtype" && m.subject
    ? m.subject.slice(m.subject.indexOf("|") + 1)
    : null;

export function matchKnown(
  current: Current,
  past: PastCase[],
  now: Date,
  limit = 3,
): { matches: KnownMatch[]; repeats: number } {
  const since = now.getTime() - KNOWN_DAYS * 86_400_000;
  const scored: KnownMatch[] = [];
  for (const p of past) {
    if (p.id === current.id || p.closedAt.getTime() < since) continue;
    // Same customer only; a shared Splunk's problems (no customer) only on the same Splunk.
    if (p.customerId !== current.customerId) continue;
    if (!p.customerId && p.connectionId !== current.connectionId) continue;
    let strength: KnownMatch["strength"] | null = null;
    let why = "";
    const same = current.members.find(
      (m) =>
        m.kind &&
        m.subject &&
        p.members.some((x) => x.kind === m.kind && x.subject === m.subject),
    );
    if (same) {
      strength = "strong";
      why = `same check: ${subjectText(same)}`;
    } else if (
      current.connectionId &&
      p.connectionId === current.connectionId &&
      p.level === current.level &&
      SERVER_LEVELS.includes(current.level) &&
      p.scheduler === current.scheduler
    ) {
      strength = "strong";
      why = current.scheduler
        ? "same search scheduler"
        : "same kind of problem on the same Splunk";
    } else {
      const kinds = new Set(current.members.map((m) => m.kind).filter(Boolean));
      const types = new Set(current.members.map(logType).filter(Boolean));
      const shared = p.members.find(
        (x) =>
          x.kind &&
          kinds.has(x.kind) &&
          (x.kind !== "telemetry_logtype" || types.has(logType(x))),
      );
      if (shared) {
        strength = "possible";
        why =
          shared.kind === "telemetry_logtype"
            ? `same log type (${logType(shared)}) on another host`
            : "same kind of check, another subject";
      }
    }
    if (!strength) continue;
    scored.push({
      situationId: p.id,
      title: p.title,
      closedAt: p.closedAt.toISOString(),
      minutes: Math.max(
        1,
        Math.round((p.closedAt.getTime() - p.openedAt.getTime()) / 60_000),
      ),
      cause: p.cause,
      side: p.side,
      note: p.note,
      strength,
      why,
    });
  }
  scored.sort(
    (a, b) =>
      (a.strength === b.strength ? 0 : a.strength === "strong" ? -1 : 1) ||
      b.closedAt.localeCompare(a.closedAt),
  );
  return {
    matches: scored.slice(0, limit),
    repeats: scored.filter((s) => s.strength === "strong").length,
  };
}

// One line for notifications and summaries: "Seen before (2×): customer side — Customer configuration change … (12 Oct)".
export function knownLine(k: {
  matches: KnownMatch[];
  repeats: number;
}): string | null {
  const m = k.matches[0];
  if (!m) return null;
  const when = new Date(m.closedAt).toISOString().slice(0, 10);
  return (
    `Seen before${k.repeats > 1 ? ` (${k.repeats}×)` : ""}: ${SIDE_LABEL[m.side]} — ${m.cause} (${when}, fixed in ${m.minutes} min)` +
    (m.note ? `. Done then: ${m.note}` : "") +
    ". Not proof it is the same cause."
  );
}
