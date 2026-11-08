import { describe, expect, it } from "vitest";
import { approvalEmail, type MailChange } from "./change-mail";

const c: MailChange = {
  number: 7,
  title: 'Restart <script>alert("x")</script>',
  change_type: "Repair",
  risk: "high",
  customer_name: "Aster & Co",
  environment: "production",
  window_start: "2026-11-09T02:00:00Z",
  window_end: "2026-11-09T03:00:00Z",
  requested_by_name: "Ada",
  what_changes: "Line one\nline two",
  reason: "Logs stopped",
  impact: null,
  steps: "1. stop",
  verification_plan: null,
  rollback: null,
  suppress_alerts: true,
  targets: [{ kind: "host", name: "lab-fw01" }],
  evidence: [
    {
      kind: "range",
      title: "What OpsX recorded",
      condition: "broken",
      summary: "1 check with problems",
    },
  ],
};

describe("approval email", () => {
  const links = {
    approve: "https://opsx.test/changes/decide/T?d=approve",
    changes: "https://opsx.test/changes/decide/T?d=return",
    reject: "https://opsx.test/changes/decide/T?d=reject",
    page: "https://opsx.test/changes/1",
  };
  it("escapes everything from the request and shows the decision buttons", () => {
    const m = approvalEmail(c, links, "2026-11-11T00:00:00Z");
    expect(m.subject).toContain("CHG-007");
    expect(m.html).not.toContain("<script>");
    expect(m.html).toContain("&lt;script&gt;");
    expect(m.html).toContain("Aster &amp; Co");
    expect(m.html).toContain("Line one<br>line two");
    expect(m.html).toContain(">Approve</a>");
    expect(m.html).toContain(">Request changes</a>");
    expect(m.html).toContain(">Reject</a>");
    expect(m.html).toMatch(/the link alone approves nothing/);
    expect(m.html).toContain("observed broken");
    expect(m.text).toContain(
      "Approve: https://opsx.test/changes/decide/T?d=approve",
    );
  });
  it("without OpsX's address, says to open OpsX instead of inventing links", () => {
    const m = approvalEmail(c, null, "2026-11-11T00:00:00Z");
    expect(m.html).not.toContain(">Approve</a>");
    expect(m.html).toContain(
      "Open OpsX › Change Management › Pending approvals",
    );
  });
});
