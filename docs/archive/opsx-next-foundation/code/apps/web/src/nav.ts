import {
  Activity,
  ArrowRightLeft,
  Building2,
  CircleDollarSign,
  DatabaseBackup,
  HeartPulse,
  LayoutDashboard,
  Network,
  ScanSearch,
  ScrollText,
  Server,
  Settings,
  ShieldCheck,
  Workflow,
  type LucideIcon,
} from "lucide-react";

// The 14 areas (docs/05-ui-specification.md §1). `built` says honestly what exists today; planned areas show
// their question and the phase that delivers them, never placeholder data.

export interface Area {
  id: string;
  title: string;
  path: string;
  icon: LucideIcon;
  question: string;
  built: boolean;
  phase: number;
  /** What the area will do, for planned areas. */
  plan?: string[];
}

export interface AreaGroup {
  label: string | null;
  areas: Area[];
}

export const NAV: AreaGroup[] = [
  {
    label: null,
    areas: [
      {
        id: "command",
        title: "Command Center",
        path: "/",
        icon: LayoutDashboard,
        question: "What needs me now, across every customer, and what can't OpsX see?",
        built: true,
        phase: 1,
      },
    ],
  },
  {
    label: "Operate",
    areas: [
      {
        id: "explorer",
        title: "Infrastructure Explorer",
        path: "/explorer",
        icon: Server,
        question: "What exists, where, and how is it doing?",
        built: true,
        phase: 2,
        plan: [
          "AWS accounts connected through IAM roles with an external ID and temporary credentials",
          "EC2, EBS, VPC, security groups and more, with coverage per account × Region × collector",
          "Denied or unreadable services shown as unknown, never as zero",
          "Every AWS call counted in a cost ledger with daily budgets",
        ],
      },
      {
        id: "operations",
        title: "Operations Studio",
        path: "/operations",
        icon: Workflow,
        question: "What am I changing, is it approved, and did it work?",
        built: true,
        phase: 3,
        plan: [
          "Select → preview → impact and cost → authorize → approve → execute → verify → evidence",
          "No environment tag means production: medium-risk changes need an approver",
          "Success only when a read-back shows the expected state",
        ],
      },
      {
        id: "topology",
        title: "Architecture & Topology",
        path: "/topology",
        icon: Network,
        question: "How is it connected, and what would a change affect?",
        built: true,
        phase: 3,
        plan: [
          "Diagrams built only from discovered relationships",
          "Unknown links stay unknown; inferred links are labelled",
        ],
      },
      {
        id: "automation",
        title: "Automation & Playbooks",
        path: "/automation",
        icon: ScrollText,
        question: "Which repeatable procedures run, and how did they go?",
        built: false,
        phase: 7,
        plan: ["Durable playbooks on Temporal with authorization, approvals, safe retries and full evidence"],
      },
    ],
  },
  {
    label: "Observe",
    areas: [
      {
        id: "monitoring",
        title: "Monitoring & Health",
        path: "/monitoring",
        icon: HeartPulse,
        question: "Is it healthy, and is the evidence fresh?",
        built: true,
        phase: 2,
        plan: ["Condition and evidence quality as two separate answers", "Missing evidence is Unknown, never Healthy"],
      },
      {
        id: "security",
        title: "Security & IAM",
        path: "/security",
        icon: ShieldCheck,
        question: "What is exposed or over-privileged, and who can do what?",
        built: true,
        phase: 3,
        plan: ["Identities, policies, trust relationships and exposure, each citing its configuration"],
      },
      {
        id: "soc",
        title: "SOC Investigations",
        path: "/soc",
        icon: ScanSearch,
        question: "What happened, and what evidence connects it?",
        built: false,
        phase: 6,
        plan: [
          "Splunk ingestion and search health",
          "AWS changes alongside log-delivery problems; correlation is never presented as cause",
        ],
      },
      {
        id: "cost",
        title: "Cost Intelligence",
        path: "/cost",
        icon: CircleDollarSign,
        question: "What does it cost, why did it change, and what can we save?",
        built: true,
        phase: 2,
        plan: [
          "Billed amounts kept apart from forecasts and estimates",
          "OpsX's own AWS API cost measured, not guessed",
        ],
      },
    ],
  },
  {
    label: "Protect",
    areas: [
      {
        id: "backup",
        title: "Backup & Recovery",
        path: "/backup",
        icon: DatabaseBackup,
        question: "What is protected, and what is proven recoverable?",
        built: true,
        phase: 4,
        plan: [
          "Application-consistent backups with signed manifests and checksums",
          "Backed up, restore-tested and verified are separate states",
        ],
      },
      {
        id: "migration",
        title: "Workload Migration",
        path: "/migration",
        icon: ArrowRightLeft,
        question: "What is moving, how far along is it, and is it verified?",
        built: false,
        phase: 5,
        plan: ["Splunk Enterprise first: Amazon Linux → Ubuntu", "Validation decides success, not a started process"],
      },
    ],
  },
  {
    label: "Govern",
    areas: [
      {
        id: "activity",
        title: "Activity & Evidence",
        path: "/activity",
        icon: Activity,
        question: "Who did what, and can we prove it?",
        built: true,
        phase: 1,
      },
      {
        id: "customers",
        title: "Customers & Integrations",
        path: "/customers",
        icon: Building2,
        question: "Which customers and environments do we run, and are they connected?",
        built: true,
        phase: 1,
      },
      {
        id: "admin",
        title: "Administration & Settings",
        path: "/admin",
        icon: Settings,
        question: "Who can do what, and is OpsX itself healthy?",
        built: true,
        phase: 1,
      },
    ],
  },
];

export const AREAS: Area[] = NAV.flatMap((g) => g.areas);

export function areaFor(pathname: string): Area | undefined {
  if (pathname === "/") return AREAS[0];
  return AREAS.find((a) => a.path !== "/" && (pathname === a.path || pathname.startsWith(`${a.path}/`)));
}
