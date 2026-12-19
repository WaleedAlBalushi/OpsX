import type { NodeType } from "../types";

// Wait for approval (Workflow Studio U7, internal). The run pauses here until a SOC lead or admin who didn't start
// the run approves (the run continues) or rejects (this step fails with the reason). Undecided requests expire.
export const approvalNode: NodeType = {
  type: "logic.approval",
  version: 1,
  title: "Wait for approval",
  category: "Logic & data",
  class: "internal",
  description:
    "Pauses the run until a SOC lead or admin (not the person who started it) approves. Rejected or expired: this step fails with the reason.",
  fields: [
    {
      key: "message",
      label: "What to approve",
      kind: "textarea",
      required: true,
      expressions: true,
      help: "Shown to the approver, e.g. {{ nodes.all.output.failed }} servers failed the check; continue with the report?",
    },
  ],
  retrySafe: true,
  dryRun: (c) => ({
    output: {
      note: "Dry run: a real run waits here for a SOC lead or admin.",
      message: c.config.message,
    },
  }),
  execute: async (c) => {
    const a = await c.approval(String(c.config.message ?? ""), {
      kind: "approval",
      message: c.config.message,
      target: c.target?.name ?? null,
    });
    return { output: { approvedBy: a.by, note: a.note, at: a.at } };
  },
};

export const APPROVAL_NODES = [approvalNode];
