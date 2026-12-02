import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../auth";
import { useLoad } from "../ui";
import { Button } from "@/components/ui/button";

// Infrastructure › Cloud: the provider and account selectors (ADR-0020). They work like the customer selector: the
// choice is in the address (?account=) and remembered in this browser, so it follows you from tab to tab.

const KEY = "opsx-cloud-account";
const remembered = (): string | null => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null; // storage unavailable: the first account is used
  }
};

/** The chosen account: from the address, else the remembered one, else the first. Unknown ids are ignored. */
export function pickAccount<T extends { id: string }>(list: T[], asked: string | null, last: string | null): T | undefined {
  return list.find((a) => a.id === asked) ?? list.find((a) => a.id === last) ?? list[0];
}

export function useCloudAccount<T extends { id: string }>(list: T[]): [T | undefined, (id: string) => void] {
  const [params, setParams] = useSearchParams();
  const set = (id: string) => {
    try {
      localStorage.setItem(KEY, id);
    } catch {
      /* still applies to this page through the address */
    }
    const p = new URLSearchParams(params);
    p.set("account", id);
    setParams(p, { replace: true });
  };
  return [pickAccount(list, params.get("account"), remembered()), set];
}

interface Provider { id: string; label: string; available: boolean; home: string | null }
interface CloudAccount { id: string; provider: string; name: string; externalId: string | null }

// These pages combine every connected account; the others show one at a time.
const ALL_ACCOUNTS = ["/aws/explore", "/aws/cost"];
const field = "h-9 max-w-full rounded-md border bg-card px-2 text-sm focus-visible:outline-2 focus-visible:outline-ring";

/** Provider and account selectors, above the cloud page's own tabs. */
export function CloudBar() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const admin = useAuth().me?.user.role === "admin";
  const p = useLoad(() => api.get<{ providers: Provider[] }>("/cloud/providers"), []);
  const a = useLoad(() => api.get<{ accounts: CloudAccount[] }>("/cloud/accounts"), [pathname]);
  const list = (a.data?.accounts ?? []).filter((x) => x.provider === "aws");
  const [account, setAccount] = useCloudAccount(list);
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Cloud">
      <select aria-label="Cloud provider" className={field} value="aws" onChange={(e) => { const x = p.data?.providers.find((y) => y.id === e.target.value); if (x?.home) navigate(x.home); }}>
        {(p.data?.providers ?? [{ id: "aws", label: "Amazon Web Services", available: true, home: "/aws" }]).map((x) => (
          <option key={x.id} value={x.id} disabled={!x.available}>{x.label}{x.available ? "" : " (not available yet)"}</option>
        ))}
      </select>
      {ALL_ACCOUNTS.includes(pathname) ? (
        list.length > 0 && <span className="text-sm text-muted-foreground">All accounts ({list.length})</span>
      ) : list.length > 0 && account ? (
        <select aria-label="Cloud account" className={field} value={account.id} onChange={(e) => setAccount(e.target.value)}>
          {list.map((x) => <option key={x.id} value={x.id}>{x.name}{x.externalId ? ` · ${x.externalId}` : ""}</option>)}
        </select>
      ) : null}
      {a.error ? <span className="text-sm text-status-warn">The account list couldn't be read.</span> : null}
      {admin && (
        <Button asChild size="sm" variant="outline" className="sm:ml-auto">
          <Link to="/connect?kind=cloud_account"><Plus aria-hidden /> Add cloud provider</Link>
        </Button>
      )}
    </div>
  );
}
