import { describe, expect, it } from "vitest";
import {
  nextStatus,
  noteRequired,
  sectionOf,
  whoProblem,
} from "./change-lifecycle";

const eng = { id: "e", role: "engineer" };
const lead = { id: "l", role: "soc_lead" };

describe("change lifecycle", () => {
  it("follows the agreed path and refuses skipping steps", () => {
    expect(nextStatus("submit", "draft")).toBe("requested");
    expect(nextStatus("approve", "requested")).toBe("approved");
    expect(nextStatus("approve", "requested", true)).toBe("scheduled");
    expect(nextStatus("return", "requested")).toBe("changes_requested");
    expect(nextStatus("resubmit", "changes_requested")).toBe("requested");
    expect(nextStatus("implement", "scheduled")).toBe("implemented");
    expect(nextStatus("verify_failed", "implemented")).toBe(
      "verification_failed",
    );
    expect(nextStatus("reimplement", "verification_failed")).toBe(
      "implemented",
    );
    expect(nextStatus("close", "verified")).toBe("closed");
    // Never implemented before approval, never approved twice, nothing after a terminal state.
    expect(nextStatus("implement", "requested")).toBeNull();
    expect(nextStatus("approve", "approved")).toBeNull();
    expect(nextStatus("cancel", "implemented")).toBeNull();
    expect(nextStatus("submit", "closed")).toBeNull();
    expect(nextStatus("verify_ok", "scheduled")).toBeNull();
  });
  it("keeps separation of duties", () => {
    expect(whoProblem("approve", lead, "l")).toMatch(/your own request/);
    expect(whoProblem("approve", eng, "x")).toMatch(/SOC lead or admin/);
    expect(whoProblem("approve", lead, "e")).toBeNull();
    expect(whoProblem("submit", lead, "e")).toMatch(/wrote the request/);
    expect(whoProblem("implement", eng, "e")).toBeNull();
    expect(whoProblem("implement", eng, "x")).toMatch(/requester, a SOC lead/);
    expect(whoProblem("verify_ok", lead, "e")).toMatch(/done by OpsX/);
    expect(whoProblem("cancel", { id: "v", role: "viewer" }, "v")).toMatch(
      /Viewers/,
    );
  });
  it("asks for notes where a reader needs them", () => {
    expect(noteRequired("reject", "requested")).toBe(true);
    expect(noteRequired("approve", "requested")).toBe(false);
    expect(noteRequired("cancel", "draft")).toBe(false);
    expect(noteRequired("cancel", "approved")).toBe(true);
  });
  it("lists each change in one section", () => {
    expect(sectionOf("requested")).toBe("pending");
    expect(sectionOf("changes_requested")).toBe("drafts");
    expect(sectionOf("verification_failed")).toBe("scheduled");
    expect(sectionOf("verified")).toBe("history");
  });
});
