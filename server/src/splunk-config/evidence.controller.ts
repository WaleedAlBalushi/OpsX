import { BadRequestException, Body, Controller, NotFoundException, Param, Post, Req } from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { Roles, type AuthedRequest } from "../auth/guard";
import { one } from "../db";
import { runFs } from "../server-files/channel";
import { cleanFsPath, FsError } from "../server-files/protocol";
import { mustViewFiles } from "../server-files/server-files.controller";
import { text, uuid } from "../validate";
import { runReader } from "./channel";
import { fail, mustView } from "./config.controller";
import { effectiveText, excerpt, MAX_EVIDENCE, sha } from "./evidence";
import { filterLog, isLogPath } from "./log-components";
import { APP_NAME, cleanPath, CONF_NAME, STANZA, type BtoolAnswer } from "./protocol";

// Save as evidence: attach a file excerpt, an effective view or a log excerpt to an
// investigation. OpsX re-reads it on the server itself (never trusts text from the browser), records where and when,
// the file's SHA-256 and change time, the customer and the server, and keeps the excerpt unchanged. Engineers, SOC
// leads and admins who may view that Splunk or server.

type B = Record<string, unknown> | undefined;
const ENGINEERS = ["engineer", "soc_lead", "admin"] as const;
const SPLUNK_LOGS = new Set(["splunkd.log", "scheduler.log", "metrics.log", "splunkd_access.log", "audit.log", "python.log", "health.log"]);

interface Situation {
  id: string;
  title: string;
  customer_id: string | null;
}
async function situationOf(b: B): Promise<Situation> {
  const s = await one<Situation>("SELECT id, title, customer_id FROM situations WHERE id = $1", [uuid(String(b?.situationId ?? ""))]);
  if (!s) throw new NotFoundException("No such investigation.");
  return s;
}
const lineArgs = (b: B) => {
  const n = (k: string) => (b?.[k] === undefined || b?.[k] === null ? null : Math.trunc(Number(b[k])));
  const from = n("fromLine");
  const to = n("toLine");
  if ((from !== null && (!Number.isFinite(from) || from < 1)) || (to !== null && (!Number.isFinite(to) || to < 1))) throw new BadRequestException("Bad line range.");
  const offset = n("offset") ?? 0;
  if (!Number.isFinite(offset) || offset < 0) throw new BadRequestException("Bad offset.");
  return { from, to, offset };
};
const mtimeOf = (w: Record<string, unknown>) => (typeof w.mtime === "number" ? new Date(w.mtime * 1000).toISOString() : null);

/** Where the evidence belongs: the investigation's customer, or (shared investigation) the target's own customer. */
interface Owner {
  customerId: string | null;
  serverId: string | null;
}

@Controller()
export class ConfigEvidenceController {
  // Save a configuration excerpt, an effective view or log lines as evidence. OpsX reads them again itself.
  @Post("splunk/config/:id/evidence")
  @Roles(...ENGINEERS)
  async splunk(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const a = await mustView(req, id);
    const s = await situationOf(b);
    const note = text(b, "note", { optional: true, max: 1000 }) ?? "";
    const owner: Owner = { customerId: s.customer_id ?? a.customerId, serverId: a.serverId };
    const eff = b?.effective as Record<string, unknown> | undefined;
    const log = b?.log as Record<string, unknown> | undefined;
    let row: Record<string, unknown>;
    if (eff) {
      const conf = String(eff.conf ?? "").replace(/\.conf$/, "");
      if (!CONF_NAME.test(conf)) throw new BadRequestException("Give a .conf name.");
      const stanza = eff.stanza ? String(eff.stanza) : null;
      if (stanza !== null && (!STANZA.test(stanza) || stanza.startsWith("-"))) throw new BadRequestException("Not a valid stanza name.");
      const app = eff.app ? String(eff.app) : null;
      if (app !== null && !APP_NAME.test(app)) throw new BadRequestException("Not a valid app name.");
      let bt: BtoolAnswer;
      try {
        bt = (await runReader(a, "btool", { conf, ...(stanza ? { stanza } : {}), ...(app ? { app } : {}) })) as unknown as BtoolAnswer;
      } catch (e) {
        fail(e);
      }
      const content = effectiveText(bt);
      row = { kind: "effective", conf, stanza, app, path: null, lines: null, file_mtime: null, file_sha256: null, content, hidden: bt.hidden ?? 0 };
    } else if (log) {
      // A log excerpt: the end of one Splunk log, filtered on the server by the components that act on one .conf.
      const file = String(log.file ?? "splunkd.log");
      if (!SPLUNK_LOGS.has(file)) throw new BadRequestException("Pick one of Splunk's own logs (splunkd.log, scheduler.log, metrics.log …).");
      const conf = log.conf ? String(log.conf).replace(/\.conf$/, "") : null;
      if (conf !== null && !CONF_NAME.test(conf)) throw new BadRequestException("Give a .conf name.");
      const path = `var/log/splunk/${file}`;
      let w: Record<string, unknown>;
      try {
        w = await runReader(a, "read", { path, from: "end" });
      } catch (e) {
        fail(e);
      }
      const f = filterLog(String(w.text ?? ""), conf);
      if (!f.lines.length) throw new BadRequestException(`No recent line in ${file} from the components that act on ${conf ? `${conf}.conf` : "it"}; nothing to save.`);
      const content = clip(f.lines.join("\n"));
      const kb = Math.round((Number(w.end ?? 0) - Number(w.offset ?? 0)) / 1024);
      row = {
        kind: "log", conf, stanza: null, app: null, path, file_sha256: null, file_mtime: mtimeOf(w), hidden: Number(w.hidden ?? 0), content,
        lines: `last ${f.lines.length} line${f.lines.length === 1 ? "" : "s"}${conf ? ` about ${conf}.conf` : ""} in the last ${kb} KB`,
      };
    } else {
      let path: string;
      try {
        path = cleanPath(b?.path);
      } catch (e) {
        fail(e);
      }
      if (!path) throw new BadRequestException("Pick a file.");
      const { from, to, offset } = lineArgs(b);
      let w: Record<string, unknown>;
      try {
        w = await runReader(a, "read", { path, offset });
      } catch (e) {
        fail(e);
      }
      if (w.binary) throw new BadRequestException("Binary files can't be saved as evidence.");
      const ex = excerpt(String(w.text ?? ""), from, to);
      if (!ex.content) throw new BadRequestException("Those lines aren't in the file (as read now).");
      row = {
        kind: isLogPath(path) ? "log" : "file", conf: null, stanza: null, app: null, path, lines: ex.lines && offset ? `${ex.lines} (from byte ${offset})` : ex.lines,
        file_mtime: mtimeOf(w), file_sha256: typeof w.sha256 === "string" ? w.sha256 : null, content: ex.content, hidden: Number(w.hidden ?? 0),
      };
    }
    return this.save(req, s, "splunk_config", a.splunkId, a.splunkName, owner, row, note);
  }

  // Save an excerpt of a server file as evidence on a situation. OpsX reads the file again itself.
  @Post("server-files/:id/evidence")
  @Roles(...ENGINEERS)
  async server(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const a = await mustViewFiles(req, id);
    const s = await situationOf(b);
    const note = text(b, "note", { optional: true, max: 1000 }) ?? "";
    let path: string;
    try {
      path = cleanFsPath(b?.path);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    if (!path) throw new BadRequestException("Pick a file.");
    const { from, to, offset } = lineArgs(b);
    let w: Record<string, unknown>;
    try {
      w = await runFs(a, "read", { path, offset });
    } catch (e) {
      throw new BadRequestException(e instanceof FsError ? e.message : (e as Error).message);
    }
    if (w.binary) throw new BadRequestException("Binary files can't be saved as evidence.");
    const ex = excerpt(String(w.text ?? ""), from, to);
    if (!ex.content) throw new BadRequestException("Those lines aren't in the file (as read now).");
    const owner: Owner = { customerId: s.customer_id ?? a.customerId, serverId: a.serverId };
    return this.save(req, s, "server_files", a.serverId, a.serverName, owner, {
      kind: isLogPath(path) ? "log" : "file", conf: null, stanza: null, app: null, path: `/${path}`,
      lines: ex.lines && offset ? `${ex.lines} (from byte ${offset})` : ex.lines,
      file_mtime: mtimeOf(w), file_sha256: null, content: ex.content, hidden: Number(w.hidden ?? 0),
    }, note);
  }

  private async save(req: AuthedRequest, s: Situation, source: string, targetId: string, targetName: string, owner: Owner, r: Record<string, unknown>, note: string) {
    const content = String(r.content ?? "");
    const ev = await one<{ id: string; captured_at: string }>(
      `INSERT INTO situation_evidence (situation_id, kind, source, target_id, target_name, path, conf, stanza, app, lines, file_mtime, file_sha256,
         content, content_sha256, hidden, note, captured_by, customer_id, server_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19) RETURNING id, captured_at`,
      [
        s.id, r.kind, source, targetId, targetName, r.path, r.conf, r.stanza, r.app, r.lines, r.file_mtime, r.file_sha256, content, sha(content),
        r.hidden ?? 0, note, req.auth.user.id, owner.customerId, owner.serverId,
      ],
    );
    await audit(req.auth.user, "situation.evidence_added", { type: "situation", id: s.id }, {
      evidence: ev!.id, source, target: targetName, kind: r.kind, path: r.path, conf: r.conf, stanza: r.stanza, lines: r.lines,
      customer_id: owner.customerId, server_id: owner.serverId, sha256: sha(content).slice(0, 16),
    }, clientIp(req));
    return { id: ev!.id, capturedAt: ev!.captured_at, situation: { id: s.id, title: s.title } };
  }
}

function clip(text: string): string {
  if (Buffer.byteLength(text, "utf8") <= MAX_EVIDENCE) return text;
  return Buffer.from(text, "utf8").subarray(0, MAX_EVIDENCE - 100).toString("utf8") + "\n… (cut at 64 KB)";
}
