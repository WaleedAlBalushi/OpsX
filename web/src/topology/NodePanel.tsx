// Who may edit the map.
import { useAuth } from "../auth";

export const useCanEdit = () => {
  const role = useAuth().me?.user.role;
  return role === "admin" || role === "soc_lead" || role === "engineer";
};

