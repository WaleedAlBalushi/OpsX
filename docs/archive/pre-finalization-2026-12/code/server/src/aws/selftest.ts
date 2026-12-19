// Read-only AWS check from inside the OpsX container, without the database: proves that the container gets the
// instance role's temporary credentials and that each permission works. Prints the doctor steps, a small inventory
// count and what every collector would discover. Usage (on the OpsX server): cli/opsxctl aws-check eu-north-1 [expected-account-id]
import { runAwsDoctor } from "./doctor";
import { clientsFor, destroy } from "./client";
import { listInstances, listVolumes, listStatus, readMetrics } from "./reads";
import { COLLECTORS } from "./collectors";
import { failureOf, makeCtx } from "./discovery";

async function main() {
  const region = process.argv[2] ?? "eu-north-1";
  const expected =
    process.argv[3] && /^\d{12}$/.test(process.argv[3])
      ? process.argv[3]
      : null;
  const auth = { mode: "default_chain" as const };
  const d = await runAwsDoctor({
    auth,
    regions: [region],
    expectedAccountId: expected,
    collectors: COLLECTORS,
  });
  for (const s of d.steps)
    console.log(
      `${s.state.toUpperCase().padEnd(4)} ${s.name}: ${s.detail}${s.fix ? `\n     fix: ${s.fix}` : ""}`,
    );
  console.log(`Doctor: ${d.status}`);
  if (d.status === "failed") process.exit(1);
  const c = clientsFor(auth, region);
  try {
    const inst = await listInstances(c);
    const vols = await listVolumes(c);
    const st = await listStatus(c);
    console.log(
      `Instances: ${inst.rows.length}${inst.complete ? "" : "+"} · volumes: ${vols.rows.length}${vols.complete ? "" : "+"} · status rows: ${st.length}`,
    );
    for (const i of inst.rows.slice(0, 20)) {
      const s = st.find((x) => x.id === i.id);
      console.log(
        `  ${i.id} ${i.name ?? "(no Name tag)"} ${i.state} ${i.config.instanceType} ${i.config.zone} · checks ${s?.instanceStatus ?? "-"}/${s?.systemStatus ?? "-"} · ${i.config.volumes.length} volume(s)`,
      );
    }
    const running = inst.rows
      .filter((i) => i.state === "running")
      .map((i) => i.id)
      .slice(0, 20);
    if (running.length) {
      const to = new Date();
      const pts = await readMetrics(
        c,
        running,
        new Date(to.getTime() - 3_600_000),
        to,
      );
      const cpu = pts.filter((p) => p.metric === "cpu");
      console.log(
        `CloudWatch points, last hour: ${pts.length} (CPU ${cpu.length})`,
      );
      for (const id of running) {
        const last = cpu.filter((p) => p.instanceId === id).at(-1);
        console.log(
          `  ${id} CPU ${last ? `${last.value.toFixed(1)}% at ${last.at}` : "no point"}`,
        );
      }
    }
  } finally {
    destroy(c);
  }
  // Every collector, read-only, without the database: what OpsX would discover and link in this Region.
  console.log("Collectors (what A1 discovery would store):");
  for (const col of COLLECTORS) {
    const { ctx, close } = makeCtx({ id: "selftest", auth, awsAccountId: d.accountId }, col.scope === "global" ? "global" : region, region);
    try {
      const r = await col.collect(ctx);
      const byType = new Map<string, number>();
      for (const row of r.rows) byType.set(row.type, (byType.get(row.type) ?? 0) + 1);
      const types = [...byType].map(([t, n]) => `${t} ${n}`).join(", ") || "none found";
      console.log(`  OK   ${col.id}: ${types} · ${r.links.length} links${r.complete ? "" : " (partial)"}`);
    } catch (e) {
      const f = failureOf(e, col);
      console.log(`  ${f.state.toUpperCase().slice(0, 4).padEnd(4)} ${col.id}: ${f.note ?? f.error}${f.missing ? ` · missing ${f.missing}` : ""}`);
    } finally {
      close();
    }
  }
}

main().catch((e) => {
  console.error(
    `aws-check failed: ${(e as Error).name}: ${(e as Error).message}`,
  );
  process.exit(1);
});
