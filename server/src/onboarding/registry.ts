import { awsAccount } from "./aws-account";
import { linuxSsh, linuxSsm } from "./servers";
import { session } from "./session";
import type { OnboardingAdapter } from "./types";

// Environment adapters (ADR-0021). People never choose one: the connection script finds out where it runs and a session
// starts the fitting ones. Azure, Google Cloud, Splunk Cloud and Microsoft Sentinel aren't built; the script and the page
// say so instead of listing empty entries.
export const ADAPTERS: OnboardingAdapter[] = [session, awsAccount, linuxSsm, linuxSsh];
export const adapterOf = (id: string): OnboardingAdapter | null => ADAPTERS.find((a) => a.id === id) ?? null;
