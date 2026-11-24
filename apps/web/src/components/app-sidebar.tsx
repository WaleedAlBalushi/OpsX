import { useQueryClient } from "@tanstack/react-query";
import { ChevronsUpDown, LogOut, Moon, ShieldHalf, Sun } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ROLE_LABEL, type Me } from "@opsx/contracts";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";
import { api } from "@/lib/api";
import { useTheme } from "@/lib/theme";
import { areaFor, NAV } from "@/nav";

export function AppSidebar({ me }: { me: Me }) {
  const { pathname } = useLocation();
  const active = areaFor(pathname);
  return (
    <Sidebar collapsible="icon" variant="inset">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <Link to="/">
                <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                  <ShieldHalf className="size-4" aria-hidden />
                </div>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold">OpsX Next</span>
                  <span className="truncate text-xs text-muted-foreground">{me.organization.name}</span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {NAV.map((group, i) => (
          <SidebarGroup key={group.label ?? i}>
            {group.label && <SidebarGroupLabel>{group.label}</SidebarGroupLabel>}
            <SidebarGroupContent>
              <SidebarMenu>
                {group.areas.map((a) => (
                  <SidebarMenuItem key={a.id}>
                    <SidebarMenuButton
                      asChild
                      isActive={active?.id === a.id}
                      tooltip={a.built ? a.title : `${a.title} · planned, Phase ${a.phase}`}
                      className={a.built ? undefined : "pr-8"}
                    >
                      <Link to={a.path} aria-current={active?.id === a.id ? "page" : undefined}>
                        <a.icon aria-hidden />
                        <span>{a.title}</span>
                      </Link>
                    </SidebarMenuButton>
                    {!a.built && (
                      <SidebarMenuBadge
                        className="text-[10px] font-normal text-muted-foreground"
                        title={`Planned in Phase ${a.phase}`}
                      >
                        P{a.phase}
                      </SidebarMenuBadge>
                    )}
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter>
        <UserMenu me={me} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function UserMenu({ me }: { me: Me }) {
  const { dark, toggle } = useTheme();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const roles = me.bindings.map(
    (b) =>
      `${ROLE_LABEL[b.role]}${b.tenantId ? ` · ${me.tenants.find((t) => t.id === b.tenantId)?.name ?? "customer"}` : ""}`,
  );
  const signOut = async () => {
    try {
      await api.post("/auth/logout");
    } finally {
      qc.clear();
      navigate("/login", { replace: true });
    }
  };
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
              <Avatar className="size-8 rounded-lg">
                <AvatarFallback className="rounded-lg">{initials(me.user.name)}</AvatarFallback>
              </Avatar>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-medium">{me.user.name}</span>
                <span className="truncate text-xs text-muted-foreground">{me.user.email}</span>
              </div>
              <ChevronsUpDown className="ml-auto size-4" aria-hidden />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="min-w-56" side="right" align="end" sideOffset={4}>
            <DropdownMenuLabel className="font-normal">
              <div className="text-sm font-medium">{me.user.name}</div>
              <div className="text-xs text-muted-foreground">{roles.join(", ") || "No role yet"}</div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={toggle}>
              {dark ? <Sun /> : <Moon />} {dark ? "Light mode" : "Dark mode"}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void signOut()}>
              <LogOut /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
