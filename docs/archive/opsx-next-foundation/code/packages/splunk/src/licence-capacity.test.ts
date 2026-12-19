import { describe, expect, it } from "vitest";
import { parseLicenceCapacity } from "./splunk-reads";

const groups = {
  entry: [
    { name: "Forwarder", content: { is_active: "0", stack_ids: ["forwarder"] } },
    { name: "Enterprise", content: { is_active: "1", stack_ids: ["enterprise"] } },
  ],
};
const stacks = {
  entry: [
    { name: "enterprise", content: { quota: "107374182400" } },
    { name: "forwarder", content: { quota: "1" } },
  ],
};
const pools = {
  entry: [
    { name: "auto", content: { stack_id: "enterprise", used_bytes: 1073741824 } },
    { name: "other", content: { stack_id: "forwarder", used_bytes: 5 } },
  ],
};

describe("parseLicenceCapacity", () => {
  it("counts only the active group's stacks", () => {
    expect(parseLicenceCapacity(groups, stacks, pools)).toEqual({
      quotaBytes: 107374182400,
      usedBytes: 1073741824,
      stacks: ["enterprise"],
    });
  });
  it("gives nothing with no active group", () => {
    expect(parseLicenceCapacity({ entry: [] }, stacks, pools)).toBeNull();
  });
  it("keeps an unreadable quota unknown, never zero", () => {
    const out = parseLicenceCapacity(groups, { entry: [{ name: "enterprise", content: { quota: "MAX" } }] }, pools);
    expect(out?.quotaBytes).toBeNull();
  });
  it("keeps usage unknown when no pool reports it", () => {
    expect(parseLicenceCapacity(groups, stacks, { entry: [] })?.usedBytes).toBeNull();
  });
});
