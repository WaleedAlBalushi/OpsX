// The signed-in user and the theme, for every page.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { api, ApiError, type Me } from "./api";

interface AuthState {
  me: Me | null;
  needsSetup: boolean;
  /** Creating the first admin from this address needs the link printed by opsxctl. */
  linkNeeded: boolean;
  ready: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [linkNeeded, setLinkNeeded] = useState(false);
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setMe(await api.get<Me>("/auth/me"));
      setNeedsSetup(false);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
      setMe(null);
      const s = await api.get<{ needsSetup: boolean; linkNeeded?: boolean }>(
        "/auth/setup",
      );
      setNeedsSetup(s.needsSetup);
      setLinkNeeded(!!s.linkNeeded);
    } finally {
      setReady(true);
    }
  }, []);

  const logout = useCallback(async () => {
    await api.post("/auth/logout");
    setMe(null);
  }, []);

  useEffect(() => {
    refresh().catch(() => setReady(true));
  }, [refresh]);

  return (
    <AuthContext.Provider value={{ me, needsSetup, linkNeeded, ready, refresh, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}

export function useTheme(): [string, () => void] {
  const [theme, setTheme] = useState(
    document.documentElement.dataset.theme ?? "dark",
  );
  const toggle = () => {
    const next = theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("opsx-theme", next);
    } catch {
      /* private mode: theme still applies for this page */
    }
    setTheme(next);
  };
  return [theme, toggle];
}
