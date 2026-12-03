import type { EnrollmentState, Stage, StepResult } from "./state";

export interface Enrollment {
  id: string;
  provider: string;
  name: string;
  customer_id: string | null;
  environment: "production" | "staging" | "test" | "lab";
  parent_id: string | null;
  server_id: string | null;
  target: string;
  capabilities: string[];
  input: Record<string, unknown>;
  facts: Record<string, unknown>;
  state: EnrollmentState;
  key_secret_id: string | null;
  created_by: string;
}

export interface CapabilitySpec {
  id: string;
  label: string;
  what: string;
  /** Can change something or stop a service: asks for the password, and for a second person in production. */
  sensitive: boolean;
  default: boolean;
}

/**
 * One step. It looks first and acts only when something is missing, so running it again is always safe. It never
 * reports success from a command that was merely accepted: `done` comes from reading the result back.
 */
export interface StepSpec {
  key: string;
  stage: Stage;
  title: string;
  run(e: Enrollment): Promise<StepResult>;
}

export interface OnboardingAdapter {
  id: string;
  label: string;
  what: string;
  kind: "session" | "cloud_account" | "server" | "siem";
  /** false: shown as "Not available yet" and can't be started. */
  available: boolean;
  why?: string;
  capabilities: CapabilitySpec[];
  steps(e: Pick<Enrollment, "capabilities">): StepSpec[];
}
