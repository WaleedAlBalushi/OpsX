import type { HealthReport, Me } from "@opsx/contracts";
import { useQuery } from "@tanstack/react-query";
import { Moon, Sun } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { StatusText } from "@/components/opsx/status";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import { useScope } from "@/lib/session";
import { useTheme } from "@/lib/theme";
import { areaFor, NAV } from "@/nav";

export function SiteHeader({ me }: { me: Me }) {
  const { pathname } = useLocation();
  const area = areaFor(pathname);
  const group = NAV.find((g) => g.areas.some((a) => a.id === area?.id))?.label;
  const { scope, setScope } = useScope();
  const { dark, toggle } = useTheme();
  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => api.get<HealthReport>("/health"),
    refetchInterval: 60_000,
  });

  return (
    <header className="flex h-(--header-height) shrink-0 items-center gap-2 border-b transition-[width,height] ease-linear">
      <div className="flex w-full items-center gap-2 px-4 lg:px-6">
        <SidebarTrigger className="-ml-1" />
        <Separator orientation="vertical" className="mx-1 data-[orientation=vertical]:h-4" />
        <Breadcrumb className="min-w-0 flex-1 overflow-hidden">
          <BreadcrumbList className="flex-nowrap">
            {group && (
              <>
                <BreadcrumbItem className="hidden md:block">{group}</BreadcrumbItem>
                <BreadcrumbSeparator className="hidden md:block" />
              </>
            )}
            <BreadcrumbItem>
              {area ? (
                <BreadcrumbPage className="truncate">{area.title}</BreadcrumbPage>
              ) : (
                <BreadcrumbLink asChild>
                  <Link to="/">Home</Link>
                </BreadcrumbLink>
              )}
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <Link to="/admin" className="hidden rounded-md px-2 py-1 hover:bg-accent sm:block">
                {health.isLoading ? (
                  <StatusText tone="unknown">Checking platform</StatusText>
                ) : health.data?.status === "ok" ? (
                  <StatusText tone="ok">Platform OK</StatusText>
                ) : (
                  <StatusText tone="warn">Platform degraded</StatusText>
                )}
              </Link>
            </TooltipTrigger>
            <TooltipContent>
              {health.data
                ? health.data.checks.map((c) => `${c.name}: ${c.ok ? "ok" : c.detail}`).join(" · ")
                : "OpsX's own database, job service and worker"}
            </TooltipContent>
          </Tooltip>
          <Select value={scope} onValueChange={setScope}>
            <SelectTrigger size="sm" className="w-32 sm:w-44" aria-label="Customer scope">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              <SelectItem value="all">All customers</SelectItem>
              {me.tenants.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="ghost"
            size="icon"
            onClick={toggle}
            aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
          >
            {dark ? <Sun /> : <Moon />}
          </Button>
        </div>
      </div>
    </header>
  );
}
