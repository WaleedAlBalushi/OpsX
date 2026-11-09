import { describe, expect, it } from "vitest";
import { addresses, approverProblem } from "./change-channels.controller";
import { rawMessage } from "../account/mail-oauth";

describe("recipients (C7)", () => {
  it("splits, lowercases and de-duplicates addresses", () => {
    expect(addresses("A@x.io, b@y.io; a@x.io", "To")).toEqual([
      "a@x.io",
      "b@y.io",
    ]);
    expect(addresses(["c@z.io"], "CC")).toEqual(["c@z.io"]);
    expect(addresses(undefined, "To")).toEqual([]);
  });
  it("refuses header injection and non-addresses", () => {
    expect(() => addresses(["a@x.io\r\nBcc: e@v.il"], "To")).toThrow();
    expect(() => addresses(["Ada <a@x.io>"], "To")).toThrow();
    expect(() => addresses(["nope"], "To")).toThrow(/isn't an email/);
  });
  it("caps the number of recipients", () => {
    const many = Array.from({ length: 21 }, (_, i) => `u${i}@x.io`);
    expect(() => addresses(many, "To")).toThrow(/at most 20/);
  });
});

describe("approver", () => {
  const lead = {
    id: "1",
    name: "Lee",
    email: "lee@x.io",
    role: "soc_lead",
    disabled: false,
  };
  it("must be an enabled SOC lead or admin who isn't the requester", () => {
    expect(approverProblem(lead, "2")).toBeNull();
    expect(approverProblem(null, "2")).toMatch(/doesn't belong/);
    expect(approverProblem({ ...lead, role: "engineer" }, "2")).toMatch(
      /isn't a SOC lead/,
    );
    expect(approverProblem({ ...lead, disabled: true }, "2")).toMatch(
      /disabled/,
    );
    expect(approverProblem(lead, "1")).toMatch(/own request/);
  });
});

describe("Gmail raw message", () => {
  it("is base64url RFC 5322 with To, Cc and both bodies", async () => {
    const raw = await rawMessage("me@gmail.com", {
      to: ["a@x.io"],
      cc: ["b@y.io"],
      subject: "[OpsX] Approval requested: CHG-001",
      html: "<p>hi</p>",
      text: "hi",
    });
    expect(raw).toMatch(/^[A-Za-z0-9_-]+$/);
    const m = Buffer.from(raw, "base64url").toString("utf8");
    expect(m).toMatch(/^From: me@gmail\.com\r$/m);
    expect(m).toMatch(/^To: a@x\.io\r$/m);
    expect(m).toMatch(/^Cc: b@y\.io\r$/m);
    expect(m).toContain("text/html");
    expect(m).toContain("text/plain");
  });
});
