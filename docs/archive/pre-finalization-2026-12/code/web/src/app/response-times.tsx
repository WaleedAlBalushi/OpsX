import { api } from "../api";
import { useScope } from "../scope";
import { useLoad } from "../ui";
import { dur, type Kpis as KpiData } from "../pages/Kpis";
import { Kpi, KpiStrip } from "./page";

// How fast problems are detected, taken and fixed this month, and how much visibility was lost (GET /api/kpis). Kept
// on the Situations page when the separate KPIs page was removed (owner, 11 Dec): it is operational, not compliance.
// OpsX's own records only; a month without data shows "—", never zero.
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

export function ResponseTimes() {
  const { scope } = useScope();
  const month = new Date().toISOString().slice(0, 7);
  const { data } = useLoad(() => api.get<{ kpis: KpiData }>(`/kpis?month=${month}${scope ? `&customerId=${scope}` : ""}`).catch(() => null), [month, scope]);
  const k = data?.kpis;
  if (!k) return null;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-medium text-muted-foreground">This month so far (UTC) · from OpsX's own records</p>
      <KpiStrip>
        <Kpi label="Time to detect" value={dur(k.mttd.avg)} tone={k.mttd.count ? (k.mttd.met === k.mttd.count ? "ok" : "warn") : "unk"} note={k.mttd.count ? `${pct(k.mttd.met, k.mttd.count)} within target · ${k.mttd.count} alarm${k.mttd.count === 1 ? "" : "s"}` : "no reporting alarm"} />
        <Kpi
          label="Time to acknowledge"
          value={dur(k.mtta.avg)}
          tone={k.mtta.count ? (k.mtta.met === k.mtta.count ? "ok" : "warn") : "unk"}
          note={k.mtta.count || k.mtta.notAcknowledged ? `${pct(k.mtta.met, k.mtta.count)} within target${k.mtta.notAcknowledged ? ` · ${k.mtta.notAcknowledged} never acknowledged` : ""}` : "no situation"}
        />
        <Kpi label="Time to recover" value={dur(k.mttr.avg)} tone={k.mttr.count ? undefined : "unk"} note={k.mttr.count ? `${k.mttr.count} verified · 90% within ${dur(k.mttr.p90)}` : "no verified recovery"} />
        <Kpi
          label="Visibility"
          value={k.visibility.percent === null ? "—" : `${k.visibility.percent}%`}
          tone={k.visibility.percent === null ? "unk" : k.visibility.percent >= 99.9 ? "ok" : k.visibility.percent >= 99 ? "warn" : "bad"}
          note={`${dur(k.blind.sourceMinutes)} of source time blind`}
        />
      </KpiStrip>
    </div>
  );
}
