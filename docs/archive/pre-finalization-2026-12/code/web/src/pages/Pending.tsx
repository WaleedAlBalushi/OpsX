import { Link } from "react-router-dom";
import { AlertTriangle } from "lucide-react";
import { Empty } from "../ui";

// Every area has its own page now; any other path is not found.
export function Pending() {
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
}
