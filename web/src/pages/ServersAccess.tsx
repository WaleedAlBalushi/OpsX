import { useState } from "react";
import { api } from "../api";
import { ErrorNote } from "../ui";

// Workflow Studio › Servers & access (U3). One question: which servers can workflows run commands on, and through
// which execution connection? Reaching a server is not permission to run anything: what may run is decided per
// command (allow-list, actions, roles). Data comes only from /api/servers and /api/execution-bindings.

// Policy of an allowed command or an integration package (U7): the lowest role of the person who starts the run,
// and whether every use waits for a SOC lead or admin. Everyone sees it; SOC leads and admins change it.
const ROLE_LABEL: Record<string, string> = {
  engineer: "Engineers and up",
  soc_lead: "SOC leads and admins",
  admin: "Admins only",
};
export function PolicyControl({
  minRole,
  needsApproval,
  canEdit,
  path,
  onDone,
}: {
  minRole: string;
  needsApproval: boolean;
  canEdit: boolean;
  path: string;
  onDone: () => void;
}) {
  const [error, setError] = useState<unknown>(null);
  const save = async (body: { minRole: string; needsApproval: boolean }) => {
    setError(null);
    try {
      await api.post(path, body);
      onDone();
    } catch (e) {
      setError(e);
    }
  };
  if (!canEdit)
    return (
      <span className="small">
        {ROLE_LABEL[minRole] ?? minRole}
        {needsApproval ? " · each use approved" : ""}
      </span>
    );
  return (
    <span
      className="row"
      style={{ gap: 6, alignItems: "center", flexWrap: "wrap" }}
    >
      <select
        aria-label="Who may use it"
        value={minRole}
        onChange={(e) => save({ minRole: e.target.value, needsApproval })}
      >
        {Object.entries(ROLE_LABEL).map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      <label className="check small">
        <input
          type="checkbox"
          checked={needsApproval}
          onChange={(e) => save({ minRole, needsApproval: e.target.checked })}
        />{" "}
        Each use approved
      </label>
      <ErrorNote error={error} />
    </span>
  );
}
