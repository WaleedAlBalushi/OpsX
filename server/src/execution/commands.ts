// Allowed commands (Workflow Studio U4, docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md §3.4). Pure rules.
//
// An engineer types a command ("df -h", "journalctl -u nginx -n 200"). OpsX splits it into arguments itself and
// refuses every character a shell would treat specially, so pipes, redirects, ";", "&&", "$()", globs, quotes and
// variables never reach a server. The arguments must then match an approved rule, written as a pattern:
//
//   uptime                              literal words only
//   systemctl status <unit>             <name>      one safe word (letters, digits, _ . @ : = , + -), never "-…"
//   journalctl -u <unit> -n <lines:1-500>  <name:a-b>  a whole number in that range
//   tail -n <lines:1-500> <file:/var/log/> <name:/prefix/>  a path under that folder, no ".."
//
// The first word is always a literal program name. A placeholder value can't start with "-", so no rule can be
// turned into a different option of the program (e.g. "--config=/etc/x").

export type Token =
  | { kind: "literal"; value: string }
  | { kind: "word"; name: string }
  | { kind: "int"; name: string; min: number; max: number }
  | { kind: "path"; name: string; prefix: string };

export const LIMITS = { maxCommand: 1000, maxArgs: 40, maxArg: 256 };

// Anything a POSIX shell, cmd.exe or PowerShell could interpret. Refused, never escaped.
const SPECIAL = /[;&|$`<>(){}[\]*?~!#\\"'^%\n\r\t\f\v\0]/;
const LITERAL = /^[A-Za-z0-9_.,:=@+/-]{1,128}$/;
const PROGRAM = /^[A-Za-z0-9_.+/-]{1,128}$/;
const WORD = /^[A-Za-z0-9_.@:=,+-]{1,128}$/;
const PATH = /^[A-Za-z0-9_./@:+-]{1,256}$/;
const NAME = /^[a-z][a-z0-9_]{0,31}$/;

export function tokenize(
  command: string,
): { argv: string[] } | { problem: string } {
  const c = command.trim();
  if (!c) return { problem: "The command is empty." };
  if (c.length > LIMITS.maxCommand)
    return {
      problem: `The command is longer than ${LIMITS.maxCommand} characters.`,
    };
  const bad = SPECIAL.exec(c.replace(/ +/g, " "));
  if (bad)
    return {
      problem: `"${bad[0] === "\n" ? "a new line" : bad[0]}" isn't allowed: commands run without a shell, so pipes, redirects, ;, &&, $( ), quotes, wildcards and variables are refused.`,
    };
  const argv = c.split(/ +/);
  if (argv.length > LIMITS.maxArgs)
    return { problem: `At most ${LIMITS.maxArgs} words.` };
  if (argv.some((a) => a.length > LIMITS.maxArg))
    return { problem: `A word is longer than ${LIMITS.maxArg} characters.` };
  return { argv };
}

export function parsePattern(
  pattern: string,
): { tokens: Token[] } | { problem: string } {
  const words = pattern.trim().split(/ +/).filter(Boolean);
  if (!words.length) return { problem: "The pattern is empty." };
  if (words.length > LIMITS.maxArgs)
    return { problem: `At most ${LIMITS.maxArgs} words.` };
  const tokens: Token[] = [];
  const names = new Set<string>();
  for (const [i, w] of words.entries()) {
    const ph = /^<([^>]+)>$/.exec(w);
    if (!ph) {
      if (!(i === 0 ? PROGRAM : LITERAL).test(w))
        return {
          problem: `"${w}" isn't a plain word (letters, digits and _ . , : = @ + / - only).`,
        };
      tokens.push({ kind: "literal", value: w });
      continue;
    }
    if (i === 0)
      return {
        problem: "The first word must be the program name, not a placeholder.",
      };
    const [name, spec] = ph[1]!.split(/:(.*)/s) as [string, string | undefined];
    if (!NAME.test(name))
      return {
        problem: `Placeholder name "${name}" must be lowercase letters, digits or _.`,
      };
    if (names.has(name))
      return { problem: `Placeholder <${name}> is used twice.` };
    names.add(name);
    if (spec === undefined) tokens.push({ kind: "word", name });
    else if (/^\d+-\d+$/.test(spec)) {
      const [min, max] = spec.split("-").map(Number) as [number, number];
      if (min > max || max > 1_000_000_000)
        return { problem: `<${name}:${spec}>: the range isn't valid.` };
      tokens.push({ kind: "int", name, min, max });
    } else if (
      spec.startsWith("/") &&
      spec.endsWith("/") &&
      PATH.test(spec) &&
      !spec.includes("..") &&
      spec.length > 1
    )
      tokens.push({ kind: "path", name, prefix: spec });
    else
      return {
        problem: `<${name}:${spec}>: use <name>, <name:1-500> or <name:/folder/>.`,
      };
  }
  return { tokens };
}

export function matchTokens(
  argv: string[],
  tokens: Token[],
): { params: Record<string, string | number> } | { why: string } {
  if (argv.length !== tokens.length)
    return {
      why: `has ${argv.length} word${argv.length === 1 ? "" : "s"}, the rule ${tokens.length}`,
    };
  const params: Record<string, string | number> = {};
  for (const [i, t] of tokens.entries()) {
    const a = argv[i]!;
    if (t.kind === "literal") {
      if (a !== t.value)
        return { why: `word ${i + 1} is "${a}", the rule needs "${t.value}"` };
    } else if (a.startsWith("-"))
      return { why: `<${t.name}> can't start with "-"` };
    else if (t.kind === "word") {
      if (!WORD.test(a))
        return { why: `<${t.name}> "${a}" isn't one safe word` };
      params[t.name] = a;
    } else if (t.kind === "int") {
      if (!/^\d{1,10}$/.test(a) || Number(a) < t.min || Number(a) > t.max)
        return { why: `<${t.name}> must be a whole number ${t.min}–${t.max}` };
      params[t.name] = Number(a);
    } else {
      if (
        !PATH.test(a) ||
        !a.startsWith(t.prefix) ||
        a.includes("..") ||
        a.includes("//")
      )
        return {
          why: `<${t.name}> must be a path under ${t.prefix} without ".."`,
        };
      params[t.name] = a;
    }
  }
  return { params };
}

export interface Rule {
  id: string;
  name: string;
  pattern: string;
  os: "linux" | "windows";
  min_role?: "engineer" | "soc_lead" | "admin";
  needs_approval?: boolean;
}

// The first approved rule the command matches, or why none does (closest rule first: same program).
export function findRule(
  command: string,
  rules: Rule[],
  os: "linux" | "windows",
):
  | {
      ok: true;
      argv: string[];
      rule: Rule;
      params: Record<string, string | number>;
    }
  | { ok: false; why: string } {
  const t = tokenize(command);
  if ("problem" in t) return { ok: false, why: t.problem };
  const mine = rules.filter((r) => r.os === os);
  const misses: string[] = [];
  for (const r of mine) {
    const p = parsePattern(r.pattern);
    if ("problem" in p) continue;
    const m = matchTokens(t.argv, p.tokens);
    if ("params" in m)
      return { ok: true, argv: t.argv, rule: r, params: m.params };
    if (p.tokens[0]?.kind === "literal" && p.tokens[0].value === t.argv[0])
      misses.push(`"${r.pattern}": ${m.why}`);
  }
  return {
    ok: false,
    why: misses.length
      ? `Not allowed. Closest approved rule${misses.length > 1 ? "s" : ""}: ${misses.slice(0, 3).join("; ")}.`
      : `Not allowed: no approved ${os === "linux" ? "Linux" : "Windows"} rule for "${t.argv[0]}". Ask a SOC lead or admin to approve one.`,
  };
}

// For a remote shell that will see the line anyway (SSH exec, SSM): every argument in single quotes. The arguments
// can't contain quotes (tokenize refuses them), so this can't be broken out of.
export function commandLine(argv: string[]): string {
  return argv.map((a) => `'${a}'`).join(" ");
}
