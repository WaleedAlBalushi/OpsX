import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { PageHeader, Section, V3Page } from "../page";

// Settings › Integrations & access (S5). "Where do I set up what OpsX may read or run, and with which rights?"
// One place that lists every access set-up. Each one keeps its own page, rules, approvals and audit; this page only
// points to them, so nothing is duplicated and no permission changes here.

interface Entry { title: string; what: string; to: string }

const GROUPS: Array<{ title: string; description: string; items: Entry[] }> = [
  {
    title: "Reading",
    description: "What OpsX may read, and with which least-privilege account.",
    items: [
      { title: "Servers", what: "Open a server: its Overview lists each set-up step, checked, with a link to where it's done.", to: "/servers" },
      { title: "Connections", what: "Splunk, AWS and other sources OpsX reads from; Connection Doctor checks each one.", to: "/connections/manage" },
      { title: "AWS accounts & access", what: "Connected AWS accounts and the read-only role each one uses.", to: "/aws/accounts" },
      { title: "Splunk configuration reader", what: "Which Splunk servers have the configuration reader, and who may read what.", to: "/splunk/config/access" },
      { title: "Server file reader", what: "Which servers have the file reader, which paths it may read, and who may open them.", to: "/servers/files/access" },
      { title: "Search studio", what: "Which roles may search on which Splunk, and each Splunk's environment.", to: "/splunk/search/access" },
    ],
  },
  {
    title: "Acting",
    description: "What OpsX may run. Everything here still goes through approvals, and production needs an Approval step.",
    items: [
      { title: "Splunk control", what: "Start, stop and restart Splunk through the operations engine. Set up per Splunk: open the Splunk, then its Control tab.", to: "/splunk" },
      { title: "Servers & access for workflows", what: "Servers that workflows may run on, and how OpsX reaches them.", to: "/workflows/servers" },
      { title: "Allowed commands", what: "Which commands workflows may run on servers.", to: "/workflows/commands" },
      { title: "API integrations", what: "Outbound APIs workflows may call (allow-list).", to: "/workflows/integrations" },
    ],
  },
  {
    title: "Sending",
    description: "Where OpsX sends alerts and messages.",
    items: [
      { title: "Notifications", what: "Email and chat channels, and who gets what.", to: "/connections/notifications" },
      { title: "Integrations", what: "Ticketing and chat integrations.", to: "/connections/integrations" },
    ],
  },
];

export function AccessHubPage() {
  return (
    <V3Page>
      <PageHeader title="Integrations & access" sub="Every set-up that decides what OpsX may read, run or send. Each opens its own page; nothing changes here." />
      {GROUPS.map((g) => (
        <Section key={g.title} title={g.title} description={g.description} flush>
          <ul className="divide-y border-t">
            {g.items.map((x) => (
              <li key={x.to}>
                <Link to={x.to} className="flex items-center gap-3 px-5 py-3 text-sm transition-colors hover:bg-accent">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-foreground">{x.title}</span>
                    <span className="block text-xs text-muted-foreground">{x.what}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ))}
    </V3Page>
  );
}
