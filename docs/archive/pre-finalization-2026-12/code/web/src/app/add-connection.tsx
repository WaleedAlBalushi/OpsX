import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../auth";
import { useScope } from "../scope";
import { Button } from "@/components/ui/button";

/** The one way to connect anything (ADR-0021). Admins only; the customer chosen at the top goes with it. */
export function AddConnection({ size = "sm", variant = "default", short, className }: { size?: "sm" | "default"; variant?: "default" | "outline"; short?: boolean; className?: string }) {
  const admin = useAuth().me?.user.role === "admin";
  const { scope } = useScope();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  if (!admin) return null;
  const start = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ id: string }>("/enrollments/start", { customerId: scope ?? undefined });
      navigate(`/connect/${r.id}`);
    } catch (e) {
      navigate("/connect", { state: { problem: (e as Error).message } });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button type="button" size={size} variant={variant} className={className} disabled={busy} aria-label="Add connection" title="Add connection" onClick={() => void start()}>
      <Plus aria-hidden /> <span className={short ? "hidden lg:inline" : undefined}>Add connection</span>
    </Button>
  );
}
