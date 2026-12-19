// Attachments for change requests (Change Management C3): PDF, images, text, logs and CSV, at most 10 MB. A file is
// accepted only when its extension and its content agree (magic bytes for binary types, valid UTF-8 without NUL for
// text), so a renamed executable or HTML page is refused. Files are served only to signed-in users, as downloads.

export const MAX_FILE = 10 * 1024 * 1024;

const EXT: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  txt: "text/plain",
  log: "text/plain",
  csv: "text/csv",
};

const starts = (b: Buffer, bytes: number[], at = 0) =>
  bytes.every((x, i) => b[at + i] === x);

export function safeName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  return (
    base
      .replace(/[\0-\x1f\x7f"<>|:*?]/g, "_")
      .trim()
      .slice(0, 200) || "file"
  );
}

export function detectFile(
  name: string,
  b: Buffer,
): { mime: string } | { problem: string } {
  if (!b.length) return { problem: "The file is empty." };
  if (b.length > MAX_FILE) return { problem: "The file is larger than 10 MB." };
  const ext = (/\.([A-Za-z0-9]{1,5})$/.exec(name)?.[1] ?? "").toLowerCase();
  const mime = EXT[ext];
  if (!mime)
    return {
      problem:
        "Only PDF, images (PNG, JPEG, GIF, WebP), text, log and CSV files are accepted.",
    };
  const ok =
    mime === "application/pdf"
      ? starts(b, [0x25, 0x50, 0x44, 0x46, 0x2d]) // %PDF-
      : mime === "image/png"
        ? starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
        : mime === "image/jpeg"
          ? starts(b, [0xff, 0xd8, 0xff])
          : mime === "image/gif"
            ? starts(b, [0x47, 0x49, 0x46, 0x38])
            : mime === "image/webp"
              ? starts(b, [0x52, 0x49, 0x46, 0x46]) &&
                starts(b, [0x57, 0x45, 0x42, 0x50], 8)
              : isText(b);
  return ok
    ? { mime }
    : { problem: `The content isn't a ${ext.toUpperCase()} file.` };
}

function isText(b: Buffer): boolean {
  const head = b.subarray(0, 65536);
  if (head.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(
      b.length > 65536
        ? head.subarray(0, head.lastIndexOf(0x0a) + 1 || head.length)
        : head,
    );
    return true;
  } catch {
    return false;
  }
}
