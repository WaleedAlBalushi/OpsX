// Run with: npm test (the server's vitest with globals). No vitest import: the production build type-checks this file.
declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => void) => void;
declare const expect: (v: unknown) => {
  toBe: (w: unknown) => void;
  toEqual: (w: unknown) => void;
  toMatchObject: (w: unknown) => void;
  toBeNull: () => void;
};
import { confTokens, counterpart, diffCounts, diffLines, fileKind, findLines, keyAtLine, logFilterFor, logTokens, modeText, outline, placeOf, scriptTokens, settingsOf, sideBySide, sizeText, stanzaAt } from "./conf-text";

const conf = `# inputs for the app
host = lab01
[monitor:///var/log/app.log]
index = app
sourcetype = app
password = ********
[default]
host = lab02
index = main`;

describe("conf viewer text", () => {
  it("colours comments, stanzas, keys, values and hidden secrets", () => {
    expect(confTokens("# a comment")).toEqual([{ k: "comment", s: "# a comment" }]);
    expect(confTokens("[monitor:///x]")[0].k).toBe("stanza");
    expect(confTokens("index = app").map((t) => t.k)).toEqual(["key", "eq", "value"]);
    expect(confTokens("pass4SymmKey = ********").map((t) => t.k)).toEqual(["key", "eq", "masked"]);
    expect(confTokens("  continuation text").map((t) => t.k)).toEqual(["plain"]);
  });
  it("marks a log line's time and level", () => {
    const t = logTokens("04-01-2026 10:00:00.123 +0000 ERROR TcpOutputProc - connection refused");
    expect(t[0]).toEqual({ k: "time", s: "04-01-2026 10:00:00.123 +0000" });
    expect(t.find((x) => x.k === "level-error")?.s).toBe("ERROR");
    expect(logTokens("x WARN y").some((x) => x.k === "level-warn")).toBe(true);
  });
  it("builds an outline and finds the stanza of a line", () => {
    const o = outline(conf);
    expect(o).toEqual([{ name: "(global)", line: 2 }, { name: "monitor:///var/log/app.log", line: 3 }, { name: "default", line: 7 }]);
    expect(stanzaAt(o, 5)?.name).toBe("monitor:///var/log/app.log");
    expect(stanzaAt(o, 2)).toBeNull();
  });
  it("reads one stanza's settings with line numbers", () => {
    const s = settingsOf(conf, "default");
    expect([...s.keys()]).toEqual(["host", "index"]);
    expect(s.get("index")).toEqual({ value: "main", line: 9 });
  });
  it("names where a file sits and its usual counterpart", () => {
    expect(placeOf("etc/apps/search/local/props.conf")).toEqual({ layer: "app local", app: "search", conf: "props" });
    expect(placeOf("etc/system/default/server.conf")).toMatchObject({ layer: "system/default", conf: "server" });
    expect(placeOf("var/log/splunk/splunkd.log").layer).toBe("logs");
    expect(counterpart("etc/apps/search/default/props.conf")).toBe("etc/apps/search/local/props.conf");
    expect(counterpart("etc/system/local/inputs.conf")).toBe("etc/system/default/inputs.conf");
    expect(counterpart("var/log/splunk/splunkd.log")).toBeNull();
    expect(fileKind("etc/apps/a/metadata/local.meta")).toBe("conf");
    expect(fileKind("var/log/splunk/splunkd.log.1")).toBe("log");
  });
  it("diffs two files line by line", () => {
    const a = ["[x]", "a = 1", "b = 2", "c = 3"];
    const b = ["[x]", "a = 1", "b = 20", "c = 3", "d = 4"];
    const ops = diffLines(a, b)!;
    expect(ops.map((o) => o.t)).toEqual(["same", "same", "del", "add", "same", "add"]);
    expect(ops[2]).toEqual({ t: "del", a: 3, b: null, s: "b = 2" });
    expect(ops[5]).toEqual({ t: "add", a: null, b: 5, s: "d = 4" });
    expect(diffCounts(ops)).toEqual({ added: 2, removed: 1 });
    expect(diffLines([], [])).toEqual([]);
    expect(diffLines(["a"], [])).toEqual([{ t: "del", a: 1, b: null, s: "a" }]);
    expect(diffLines(Array.from({ length: 300 }, (_, i) => `a${i}`), Array.from({ length: 300 }, (_, i) => `b${i}`), 100)).toBeNull();
  });
  it("lays a diff out side by side, a removed line next to its replacement", () => {
    const rows = sideBySide(diffLines(["[x]", "a = 1", "b = 2"], ["[x]", "a = 10", "b = 2", "c = 3"])!);
    expect(rows.map((r) => [r.left?.t ?? null, r.right?.t ?? null])).toEqual([["same", "same"], ["del", "add"], ["same", "same"], [null, "add"]]);
    expect(rows[1]).toEqual({ left: { n: 2, s: "a = 1", t: "del" }, right: { n: 2, s: "a = 10", t: "add" } });
  });
  it("classifies and colours server files (scripts, YAML, .env, system configs, logs)", () => {
    expect(fileKind("etc/nginx/nginx.conf")).toBe("conf");
    expect(fileKind("etc/mysql/my.cnf")).toBe("conf");
    expect(fileKind("etc/systemd/system/app.service")).toBe("conf");
    expect(fileKind("var/log/syslog")).toBe("log");
    expect(fileKind("home/a/app/error.log.1")).toBe("log");
    expect(fileKind("opt/app/deploy.sh")).toBe("script");
    expect(fileKind("etc/ssh/sshd_config")).toBe("script");
    expect(fileKind("srv/app/docker-compose.yml")).toBe("script");
    expect(fileKind("etc/hostname")).toBe("text");
    expect(scriptTokens("# comment")[0].k).toBe("comment");
    expect(scriptTokens("PermitRootLogin no").map((t) => t.k)).toEqual(["key", "eq", "value"]);
    expect(scriptTokens("  image: nginx:1.27").map((t) => t.k)).toEqual(["plain", "key", "eq", "value"]);
    expect(scriptTokens("DB_PASSWORD=********").map((t) => t.k)).toEqual(["key", "eq", "masked"]);
    expect(scriptTokens("echo hello").map((t) => t.k)).toEqual(["key", "eq", "value"]);
  });
  it("knows the setting on a line and which log lines relate to a .conf", () => {
    expect(keyAtLine(conf, 4)).toBe("index");
    expect(keyAtLine(conf, 3)).toBeNull();
    expect(keyAtLine(conf, 1)).toBeNull();
    const f = logFilterFor("inputs", "inputs.conf");
    expect(f("11-29-2026 10:00:00.000 +0000 WARN  TailReader [123 tailreader0] - Could not open file")).toBe(true);
    expect(f("11-29-2026 10:00:00.000 +0000 INFO  Metrics - group=queue")).toBe(false);
    expect(f("ERROR ConfPathMapper - bad stanza in /opt/splunk/etc/system/local/inputs.conf")).toBe(true);
    expect(logFilterFor("savedsearches", "savedsearches.conf")("WARN  SavedSplunker - skipped")).toBe(true);
    expect(logFilterFor(null, "")("anything")).toBe(false);
  });
  it("finds lines and formats sizes and permissions", () => {
    expect(findLines(conf.split("\n"), "INDEX")).toEqual([3, 8]);
    expect(findLines(["a"], "  ")).toEqual([]);
    expect(sizeText(512)).toBe("512 B");
    expect(sizeText(2048)).toBe("2.0 KB");
    expect(sizeText(3 * 1024 * 1024)).toBe("3.0 MB");
    expect(modeText("644")).toBe("rw-r--r--");
    expect(modeText("0755")).toBe("rwxr-xr-x");
    expect(modeText(null)).toBe("—");
  });
});
