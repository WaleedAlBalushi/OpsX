import { Link, useParams } from "react-router-dom";
import {
  AlertTriangle,
  BookOpen,
  CheckSquare,
  FlaskConical,
} from "lucide-react";
import type { ReactNode } from "react";
import { Empty, PageHead } from "../ui";

// Areas that need evidence. They stay honest and empty until a connector delivers data.
const AREAS: Record<string, { title: string; icon: ReactNode; text: string }> =
  {
    playbooks: {
      title: "Playbooks",
      icon: <BookOpen size={22} />,
      text: "The workflow editor arrives with the first connector, so every step can read real evidence.",
    },
    changes: {
      title: "Change Approval",
      icon: <CheckSquare size={22} />,
      text: "Change requests need assets and evidence to point at. Available after the first connection.",
    },
    lab: {
      title: "Lab & Scenarios",
      icon: <FlaskConical size={22} />,
      text: "Lab scenarios run against the AWS lab once its Splunk servers are connected.",
    },
  };

export function Pending() {
  const { area = "" } = useParams();
  const a = AREAS[area];
  if (!a)
    return (
      <Empty
        icon={<AlertTriangle size={22} />}
        title="Page not found"
        action={
          <Link className="btn" to="/">
            Go home
          </Link>
        }
      />
    );
  return (
    <>
      <PageHead title={a.title} />
      <Empty
        icon={a.icon}
        title="Waiting for evidence"
        action={
          <Link className="btn btn-primary" to="/connections">
            Go to Connections
          </Link>
        }
      >
        {a.text}
      </Empty>
    </>
  );
}
