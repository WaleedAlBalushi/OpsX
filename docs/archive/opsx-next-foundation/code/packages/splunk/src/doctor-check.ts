// One step of a connection check (Connection Doctor), shared by Splunk reads and the doctor.
// Ported from main setup/doctor.ts (0d33fee).

export type CheckState = "ok" | "warn" | "fail" | "skip";
export interface Check {
  name: string;
  state: CheckState;
  detail: string;
  fix?: string;
  // Evidence: where and how the step looked (shown under the step), e.g. "Splunk 01 · | tstats …".
  query?: string;
  // TLS step only: SHA-256 fingerprint of the presented certificate, so an admin can pin it.
  fingerprint?: string;
  // Investigation steps: a real finding that cannot explain this problem (e.g. a red IOWait for a silent source).
  offPath?: boolean;
}
