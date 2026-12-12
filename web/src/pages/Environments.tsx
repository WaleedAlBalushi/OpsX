
// Splunk Operations · Environments. Primary question: "Is each customer's Splunk reachable and working?"
// Lost access is "Integration unavailable", never "Splunk down": OpsX can only say what it can read.

export interface Env {
  id: string;
  name: string;
  customerId: string | null;
  reachable: boolean;
  health: string;
  healthNote: string | null;
  lastRead: string | null;
  infrastructure: { condition: string; note: string };
  resources: {
    cpuPercent: number | null;
    memPercent: number | null;
    disk: { mount: string; freeMb: number | null; usedPercent: number | null } | null;
  } | null;
}

