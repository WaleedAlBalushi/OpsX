import { describe, expect, it } from "vitest";
import { effectiveText, excerpt, MAX_LINES } from "./evidence";
import { explain, parseSpec } from "./spec";

const SPEC = `# inputs.conf.spec header comment
[default]
host = <string>
* Sets the host key/field to a static value for this input stanza.
* Default: the host name of the machine
index = <string>
* Sets the index to store events from this input.
* Default: main

[monitor://<path>]
* Monitors files.
whitelist = <regular expression>
* Only files whose paths match this expression are monitored.
crcSalt = <string>
* Use this setting to force the input to consume files
  that have matching CRCs.

[SPLUNK_TCP]
TRANSFORMS-<class> = <transform_stanza_name>
* A comma-separated list of transforms.
`;

describe("setting explanations from the server's own spec file", () => {
  const entries = parseSpec(SPEC);
  it("reads stanzas, keys, types, descriptions and defaults", () => {
    expect(entries.map((e) => `${e.stanza}:${e.key}`)).toEqual(["default:host", "default:index", "monitor://<path>:whitelist", "monitor://<path>:crcSalt", "SPLUNK_TCP:TRANSFORMS-<class>"]);
    expect(entries[0]).toMatchObject({ type: "<string>", default: "the host name of the machine" });
    expect(entries[3].text).toBe("Use this setting to force the input to consume files that have matching CRCs.");
  });
  it("finds an exact key, preferring the matching stanza pattern", () => {
    expect(explain(entries, "whitelist", "monitor:///var/log/app.log")[0].stanza).toBe("monitor://<path>");
    expect(explain(entries, "index", "monitor:///x")[0]).toMatchObject({ key: "index", default: "main" });
  });
  it("matches pattern keys like TRANSFORMS-<class>, and says nothing for unknown keys", () => {
    expect(explain(entries, "TRANSFORMS-route", null)[0].key).toBe("TRANSFORMS-<class>");
    expect(explain(entries, "bogusKeyOpsX", "default")).toEqual([]);
  });
});

describe("evidence excerpts", () => {
  const text = Array.from({ length: 1000 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
  it("keeps the chosen lines, or the whole window, bounded", () => {
    expect(excerpt(text, 10, 12)).toEqual({ content: "line 10\nline 11\nline 12", lines: "10-12" });
    expect(excerpt(text, 12, 10).lines).toBe("10-12");
    expect(excerpt(text, null, null).content.split("\n")).toHaveLength(MAX_LINES);
    expect(excerpt("a\nb\n", 5, 9)).toEqual({ content: "", lines: null }); // outside the file: nothing (the API refuses it)
  });
  it("writes an effective view as text with each setting's source file", () => {
    const t = effectiveText({
      conf: "inputs", stanza: "default", app: null, hidden: 0, exit: 0, stderr: "", partial: null,
      files: ["etc/system/local/inputs.conf", "etc/system/default/inputs.conf"],
      stanzas: [{ name: "default", file: 1, settings: [["host", "lab01", 0], ["index", "main", 1]] }],
    });
    expect(t).toContain("[default]    # header in etc/system/default/inputs.conf");
    expect(t).toContain("host = lab01    # etc/system/local/inputs.conf");
  });
});
