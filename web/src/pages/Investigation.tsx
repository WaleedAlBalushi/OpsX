
// The read-only playbook OpsX ran for an issue: its steps and a plain conclusion.

export interface InvestigationData {
  playbook: string;
  title: string;
  steps: Array<{
    name: string;
    state: "ok" | "warn" | "fail" | "skip";
    detail: string;
    fix?: string;
    query?: string;
    offPath?: boolean;
  }>;
  conclusion: string;
  ranAt: string;
  // Splunk's own log around the start; `onPath` is set by the issue API (data path or not).
  log?: {
    connectionId: string;
    connection: string;
    errorLines: number;
    top: Array<{
      id: string;
      level: string;
      component: string;
      area: string;
      harm: string;
      pattern: string;
      count: number;
      onPath?: boolean;
    }>;
  };
}

