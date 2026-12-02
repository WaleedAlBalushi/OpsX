import { awsAccount } from "./aws-account";
import { linuxSsm } from "./linux-ssm";
import type { OnboardingAdapter } from "./types";

// What OpsX can connect by itself. Anything not built is listed as "Not available yet", with the reason, and refused.
const planned = (id: string, label: string, kind: OnboardingAdapter["kind"], what: string, why: string): OnboardingAdapter => ({ id, label, kind, what, why, available: false, capabilities: [], steps: () => [] });

export const ADAPTERS: OnboardingAdapter[] = [
  awsAccount,
  linuxSsm,
  planned("linux_ssh", "Linux server outside AWS", "server", "One command on the server.", "Not built yet. Today: Settings › Connections (SSH) and each feature's set-up."),
  planned("splunk_cloud", "Splunk Cloud", "siem", "Through Splunk's APIs; no agent.", "Not built yet."),
  planned("sentinel", "Microsoft Sentinel", "siem", "Through the Azure APIs; no agent.", "Not built yet."),
  planned("azure", "Microsoft Azure", "cloud_account", "Subscription inventory and cost.", "Not built yet."),
  planned("gcp", "Google Cloud", "cloud_account", "Project inventory and cost.", "Not built yet."),
];
export const adapterOf = (id: string): OnboardingAdapter | null => ADAPTERS.find((a) => a.id === id) ?? null;
