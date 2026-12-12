// The shortening rule behind <Explain> (explain.tsx), kept apart so it can be tested without React.

const MAX = 96;

/** The first sentence of a long text, or null when the text is already short. */
export function firstLine(text: string, max = MAX): string | null {
  const s = text.replace(/\s+/g, " ").trim();
  if (s.length <= max) return null;
  const m = s.match(/^(.{16,}?[.;:])(?=\s|$)/);
  if (m && m[1]!.length <= max + 24) return m[1]!.replace(/[.;:]$/, "");
  return `${s.slice(0, max).replace(/\s+\S*$/, "")}…`;
}
