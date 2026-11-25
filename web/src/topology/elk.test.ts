// Run with: npm test (the server's vitest with globals). No vitest import: the production build type-checks this file.
import { NODE_H, NODE_W } from "./model";
import { elkLayout } from "./elk";

declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => Promise<void> | void) => void;
declare const expect: (v: unknown) => { toBe: (w: unknown) => void };

describe("automatic map layout (ELK)", () => {
  it("places data left to right: source, Splunk, index", async () => {
    const pos = await elkLayout(
      [{ key: "index" }, { key: "host" }, { key: "splunk" }],
      [
        { from: "host", to: "splunk" },
        { from: "splunk", to: "index" },
      ],
    );
    expect(pos.get("host")!.x < pos.get("splunk")!.x).toBe(true);
    expect(pos.get("splunk")!.x < pos.get("index")!.x).toBe(true);
  });

  it("never overlaps boxes, places unlinked ones too, and ignores links to unknown boxes", async () => {
    const nodes = Array.from({ length: 8 }, (_, i) => ({ key: `n${i}` }));
    const pos = await elkLayout(nodes, [
      { from: "n0", to: "n1" },
      { from: "n0", to: "n2" },
      { from: "n2", to: "ghost" },
      { from: "n3", to: "n3" },
    ]);
    expect(pos.size).toBe(8);
    const list = [...pos.values()];
    let overlaps = 0;
    for (let a = 0; a < list.length; a++)
      for (let b = a + 1; b < list.length; b++)
        if (Math.abs(list[a]!.x - list[b]!.x) < NODE_W && Math.abs(list[a]!.y - list[b]!.y) < NODE_H) overlaps++;
    expect(overlaps).toBe(0);
  });

  it("returns nothing for an empty map", async () => {
    expect((await elkLayout([], [])).size).toBe(0);
  });
});
