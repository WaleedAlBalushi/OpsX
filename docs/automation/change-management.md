# Change requests

For work that people do: OpsX keeps the request, the decision, the evidence, and checks afterwards whether it worked.

<!-- diagram: automation/change-request-lifecycle -->
```mermaid
%% Purpose: a change request from draft to closed. OpsX executes nothing here; people do the work.
stateDiagram-v2
  direction LR
  state "Draft" as draft
  state "Submitted" as sub
  state "Returned" as ret
  state "Approved" as app
  state "Scheduled" as sch
  state "Implemented" as imp
  state "Verified" as verd
  state "Verification failed" as vf
  state "Rejected" as rej
  state "Cancelled" as can
  [*] --> draft
  draft --> sub: send for approval
  sub --> app: another person approves
  sub --> rej: rejected, with a reason
  sub --> ret: changes asked
  ret --> sub: sent again
  app --> sch: has a window
  sch --> imp: the work is recorded
  app --> imp: the work is recorded
  imp --> verd: every condition met by fresh evidence
  imp --> vf: one failed, or no evidence by the deadline
  vf --> imp: done again
  verd --> [*]: closed
  draft --> can
  app --> can
```

<sub>Source: [change-request-lifecycle.mmd](../diagrams/automation/change-request-lifecycle.mmd) · [SVG](../diagrams/automation/change-request-lifecycle.svg)</sub>
<!-- /diagram -->

| Step | Rule ([change-lifecycle.ts](../../server/src/assurance/change-lifecycle.ts)) |
|---|---|
| Write | What, why, risk, roll-back, targets picked from what OpsX knows, an optional window |
| Evidence | Optional. Each item is frozen when attached: a problem, a report, a state, a file, a link. Missing evidence is written as missing |
| Decide | Another person, on screen or from an email link after signing in. A changed request needs a new decision |
| Window | Muting alerts is a separate choice, limited to chosen checks and the window |
| Implement | The person who did the work records it. OpsX executes nothing |
| Verify | Every chosen condition needs fresh evidence **after** the work: a check healthy for N minutes, a source reporting again, a problem closed. No evidence by the deadline is *failed*, never passed |
| Close | With everything attached, kept as long as the settings say |

**One transition function** handles screen and email in one locked transaction, so a request can't be decided twice.

Change requests have their own pages, reached from *Change history*. A production restart of a Splunk needs one.

Attachments: PDF, images, text, logs and CSV up to 10 MB. The content must match the extension.
