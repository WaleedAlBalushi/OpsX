import type { Condition, EvidenceQuality } from "@opsx/contracts";
import { StatusText, type Tone } from "@/components/opsx/status";

// Condition and evidence quality are two answers, shown side by side, never merged into one colour.

export const CONDITION: Record<Condition, { tone: Tone; word: string }> = {
  healthy: { tone: "ok", word: "Healthy" },
  degraded: { tone: "warn", word: "Degraded" },
  broken: { tone: "bad", word: "Broken" },
  not_running: { tone: "info", word: "Not running" },
  unknown: { tone: "unknown", word: "Unknown" },
};

export const EVIDENCE: Record<EvidenceQuality, { tone: Tone; word: string }> = {
  fresh: { tone: "ok", word: "Fresh" },
  stale: { tone: "warn", word: "Stale" },
  never: { tone: "unknown", word: "Never read" },
  denied: { tone: "bad", word: "Denied" },
  failed: { tone: "bad", word: "Read failing" },
};

export function ConditionText({ condition, className }: { condition: Condition; className?: string }) {
  return (
    <StatusText tone={CONDITION[condition].tone} className={className}>
      {CONDITION[condition].word}
    </StatusText>
  );
}

export function EvidenceText({ evidence }: { evidence: EvidenceQuality }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      Evidence:{" "}
      <StatusText tone={EVIDENCE[evidence].tone} className="text-xs">
        {EVIDENCE[evidence].word}
      </StatusText>
    </span>
  );
}
