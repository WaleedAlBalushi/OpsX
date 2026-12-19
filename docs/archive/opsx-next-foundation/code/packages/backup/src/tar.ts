// A minimal tar writer (POSIX ustar, with a pax header for long paths) for "download a verified copy". No
// dependency: only regular files are written, which is all a recovery point contains.

const BLOCK = 512;

function octal(n: number, width: number): string {
  return n.toString(8).padStart(width - 1, "0") + "\0";
}

function header(name: string, size: number, mode: number, mtime: number, type: "0" | "x", prefix = ""): Buffer {
  const h = Buffer.alloc(BLOCK, 0);
  h.write(name, 0, 100, "utf8");
  h.write(octal(mode & 0o7777, 8), 100, 8, "ascii");
  h.write(octal(0, 8), 108, 8, "ascii");
  h.write(octal(0, 8), 116, 8, "ascii");
  h.write(octal(size, 12), 124, 12, "ascii");
  h.write(octal(Math.floor(mtime), 12), 136, 12, "ascii");
  h.fill(" ", 148, 156);
  h.write(type, 156, 1, "ascii");
  h.write("ustar\0", 257, 6, "ascii");
  h.write("00", 263, 2, "ascii");
  h.write(prefix, 345, 155, "utf8");
  let sum = 0;
  for (const b of h) sum += b;
  h.write(octal(sum, 7) + " ", 148, 8, "ascii");
  return h;
}

const pad = (n: number) => Buffer.alloc((BLOCK - (n % BLOCK)) % BLOCK, 0);

function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`;
  let len = body.length + 1;
  while (String(len).length + body.length !== len) len = String(len).length + body.length;
  return `${len}${body}`;
}

/** The header block(s) for one file. Paths are stored relative (no leading "/", no ".."). */
export function fileHeader(path: string, size: number, mode: number, mtimeSec: number): Buffer {
  const name = path.replace(/^\/+/, "");
  if (name.split("/").includes("..")) throw new Error(`Unsafe path in archive: ${path}`);
  if (Buffer.byteLength(name) <= 100) return header(name, size, mode, mtimeSec, "0");
  const cut = name.lastIndexOf("/", 155);
  if (cut > 0 && Buffer.byteLength(name.slice(0, cut)) <= 155 && Buffer.byteLength(name.slice(cut + 1)) <= 100)
    return header(name.slice(cut + 1), size, mode, mtimeSec, "0", name.slice(0, cut));
  const pax = Buffer.from(paxRecord("path", name));
  return Buffer.concat([
    header("PaxHeader", pax.length, 0o644, mtimeSec, "x"),
    pax,
    pad(pax.length),
    header(name.slice(-100), size, mode, mtimeSec, "0"),
  ]);
}

export const filePadding = pad;
export const tarEnd = () => Buffer.alloc(BLOCK * 2, 0);
