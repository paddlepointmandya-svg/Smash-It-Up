import { useQueryClient } from "@tanstack/react-query";
import { clsx } from "clsx";
import {
  CalendarDays,
  LayoutDashboard,
  Inbox,
  LogOut,
  IndianRupee,
  Package,
  QrCode,
  ScanLine,
  Settings,
  ShoppingCart,
  Tags,
  UserPlus,
  Users,
  Warehouse,
  Wallet,
  Wrench,
} from "lucide-react";
import type { ComponentType } from "react";
import { Navigate, NavLink, Outlet, useLocation } from "react-router";
import { Logo, Spinner } from "../design-system";
import { NewVersionBanner } from "./NewVersionBanner";
import { can, logout } from "../lib/api";
import { useEnsureSession } from "../lib/session";
import { useRequestCount } from "./requests";

interface NavItem {
  to: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  permission: string;
  end?: boolean;
}

export const ADMIN_NAV: NavItem[] = [
  { to: "/admin", label: "Live courts", icon: LayoutDashboard, permission: "bookings.view", end: true },
  { to: "/admin/walk-in", label: "Walk-in", icon: UserPlus, permission: "bookings.create" },
  { to: "/admin/requests", label: "Requests", icon: Inbox, permission: "bookings.view" },
  { to: "/admin/bookings", label: "Bookings", icon: CalendarDays, permission: "bookings.view" },
  { to: "/admin/check-in", label: "Check-in", icon: ScanLine, permission: "bookings.checkin" },
  { to: "/admin/shop", label: "Shop", icon: ShoppingCart, permission: "pos.sell" },
  { to: "/admin/equipment", label: "Equipment", icon: Warehouse, permission: "rentals.manage" },
  { to: "/admin/stock", label: "Stock", icon: Package, permission: "inventory.view" },
  { to: "/admin/money", label: "Money", icon: IndianRupee, permission: "reports.view" },
  { to: "/admin/day-close", label: "Close the day", icon: Wallet, permission: "cash.close" },
  { to: "/admin/qr", label: "QR codes", icon: QrCode, permission: "qr.manage" },
  { to: "/admin/courts", label: "Courts", icon: Wrench, permission: "bookings.view" },
  { to: "/admin/pricing", label: "Pricing", icon: Tags, permission: "bookings.view" },
  { to: "/admin/staff", label: "Staff", icon: Users, permission: "staff.manage" },
  { to: "/admin/settings", label: "Settings", icon: Settings, permission: "settings.manage" },
];

const ROLE_LABEL: Record<string, string> = {
  owner: "Owner",
  manager: "Manager",
  reception: "Reception",
  inventory_manager: "Inventory",
};

export function AdminLayout() {
  const { session, checking } = useEnsureSession("staff");
  const location = useLocation();
  const qc = useQueryClient();
  const requests = useRequestCount(!!session);
  // Shared desk tablets: drop cached bookings and customers so the next person starts clean.
  const signOut = () => void logout("staff").finally(() => qc.removeQueries({ queryKey: ["admin"] }));
  if (checking) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Spinner label="Checking your session" />
      </div>
    );
  }
  if (!session) {
    return <Navigate to={`/admin/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  }
  const items = ADMIN_NAV.filter((i) => can(session, i.permission));
  const role = session.principal.roles.map((r) => ROLE_LABEL[r] ?? r).join(", ");

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[15rem_1fr]">
      <aside className="border-b border-line bg-court lg:sticky lg:top-0 lg:h-dvh lg:border-b-0 lg:border-r no-print">
        <div className="flex items-center justify-between gap-3 px-4 py-3 lg:flex-col lg:items-start lg:py-5">
          <div className="flex items-center gap-2">
            <Logo size={40} />
            <div>
              <p className="display text-xl leading-none">CourtOS</p>
              <p className="text-xs text-fog">Smash It Up desk</p>
            </div>
          </div>
          <button
            type="button"
            onClick={signOut}
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-mist hover:bg-raised hover:text-chalk lg:hidden"
          >
            <LogOut className="size-4" aria-hidden /> Sign out
          </button>
        </div>
        <nav aria-label="Desk" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:overflow-visible">
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                clsx(
                  "flex min-h-11 shrink-0 items-center gap-2.5 rounded-xl px-3 text-sm font-semibold transition-colors",
                  isActive ? "bg-deep text-chalk" : "text-mist hover:bg-raised hover:text-chalk",
                )
              }
            >
              {({ isActive }) => (
                <>
                  <item.icon className={clsx("size-5", isActive ? "text-lime" : "")} />
                  {item.label}
                  {item.to === "/admin/requests" && (requests.data?.new ?? 0) > 0 ? (
                    <span className="rounded-full bg-lime px-2 text-xs font-bold text-night" aria-label={`${requests.data?.new} new`}>
                      {requests.data?.new}
                    </span>
                  ) : null}
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="hidden px-4 pt-4 lg:absolute lg:bottom-4 lg:block">
          <p className="text-sm font-semibold">{session.principal.name}</p>
          <p className="text-xs text-fog">{role}</p>
          <button
            type="button"
            onClick={signOut}
            className="mt-2 inline-flex items-center gap-1.5 text-sm text-mist hover:text-chalk"
          >
            <LogOut className="size-4" aria-hidden /> Sign out
          </button>
        </div>
      </aside>
      <main className="flex min-w-0 flex-col gap-4 px-4 py-5 lg:px-8 lg:py-7">
        <NewVersionBanner />
        <div className="min-w-0">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
