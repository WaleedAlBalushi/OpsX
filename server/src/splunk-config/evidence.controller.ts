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
import { effectiveText, excerpt, sha } from "./evidence";
import { APP_NAME, cleanPath, CONF_NAME, STANZA, type BtoolAnswer } from "./protocol";

// Save as evidence (Phase 4 §5): attach a file excerpt or an effective view to an investigation. OpsX re-reads it on
// the server itself (never trusts text from the browser), records where and when, the file's SHA-256 and change time,
// and keeps the excerpt unchanged. Engineers, SOC leads and admins who may view that Splunk or server.

type B = Record<string, unknown> | undefined;
const ENGINEERS = ["engineer", "soc_lead", "admin"] as const;

async function situationOf(b: B) {
  const s = await one<{ id: string; title: string }>("SELECT id, title FROM situations WHERE id = $1", [uuid(String(b?.situationId ?? ""))]);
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

@Controller()
export class ConfigEvidenceController {
  @Post("splunk/config/:id/evidence")
  @Roles(...ENGINEERS)
  async splunk(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const a = await mustView(req, id);
    const s = await situationOf(b);
    const note = text(b, "note", { optional: true, max: 1000 }) ?? "";
    const eff = b?.effective as Record<string, unknown> | undefined;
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
        kind: "file", conf: null, stanza: null, app: null, path, lines: ex.lines && offset ? `${ex.lines} (from byte ${offset})` : ex.lines,
        file_mtime: typeof w.mtime === "number" ? new Date(w.mtime * 1000).toISOString() : null, file_sha256: typeof w.sha256 === "string" ? w.sha256 : null,
        content: ex.content, hidden: Number(w.hidden ?? 0),
      };
    }
    return this.save(req, s, "splunk_config", a.splunkId, a.splunkName, row, note);
  }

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
    return this.save(req, s, "server_files", a.serverId, a.serverName, {
      kind: "file", conf: null, stanza: null, app: null, path: `/${path}`, lines: ex.lines && offset ? `${ex.lines} (from byte ${offset})` : ex.lines,
      file_mtime: typeof w.mtime === "number" ? new Date(w.mtime * 1000).toISOString() : null, file_sha256: null, content: ex.content, hidden: Number(w.hidden ?? 0),
    }, note);
  }

  private async save(req: AuthedRequest, s: { id: string; title: string }, source: string, targetId: string, targetName: string, r: Record<string, unknown>, note: string) {
    const content = String(r.content ?? "");
    const ev = await one<{ id: string; captured_at: string }>(
      `INSERT INTO situation_evidence (situation_id, kind, source, target_id, target_name, path, conf, stanza, app, lines, file_mtime, file_sha256,
         content, content_sha256, hidden, note, captured_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING id, captured_at`,
      [s.id, r.kind, source, targetId, targetName, r.path, r.conf, r.stanza, r.app, r.lines, r.file_mtime, r.file_sha256, content, sha(content), r.hidden ?? 0, note, req.auth.user.id],
    );
    await audit(req.auth.user, "situation.evidence_added", { type: "situation", id: s.id },
      { evidence: ev!.id, source, target: targetName, kind: r.kind, path: r.path, conf: r.conf, stanza: r.stanza, lines: r.lines, sha256: sha(content).slice(0, 16) }, clientIp(req));
    return { id: ev!.id, capturedAt: ev!.captured_at, situation: s };
  }
}
