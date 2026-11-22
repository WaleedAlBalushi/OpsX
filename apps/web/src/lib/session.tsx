import { can as canDo, type Me, type Permission } from "@opsx/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError, api, setScopeHeader } from "./api";

// The signed-in user and the customer scope ("all" or one tenant). Scope is remembered per viewer in the
// browser; the server re-checks it on every request.

export function useMe() {
  return useQuery<Me | null>({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return await api.get<Me>("/auth/me");
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
    retry: false,
  });
}

export function useCan() {
  const { data } = useMe();
  return useCallback((p: Permission) => !!data && canDo(data.bindings, p), [data]);
}

interface ScopeState {
  scope: string;
  setScope: (s: string) => void;
}

const ScopeContext = createContext<ScopeState>({ scope: "all", setScope: () => {} });

function readScope(): string {
  try {
    return localStorage.getItem("opsx-scope") ?? "all";
  } catch {
    return "all";
  }
}

export function ScopeProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const [scope, setScopeState] = useState(() => {
    const s = readScope();
    setScopeHeader(s);
    return s;
  });

  const setScope = useCallback(
    (s: string) => {
      setScopeHeader(s);
      setScopeState(s);
      try {
        localStorage.setItem("opsx-scope", s);
      } catch {
        // not persisted
      }
      // Everything except the identity depends on scope.
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "me" });
    },
    [qc],
  );

  // A remembered customer the user can no longer see falls back to "all".
  useEffect(() => {
    if (me && scope !== "all" && !me.tenants.some((t) => t.id === scope)) setScope("all");
  }, [me, scope, setScope]);

  const value = useMemo(() => ({ scope, setScope }), [scope, setScope]);
  return <ScopeContext.Provider value={value}>{children}</ScopeContext.Provider>;
}

export const useScope = () => useContext(ScopeContext);
