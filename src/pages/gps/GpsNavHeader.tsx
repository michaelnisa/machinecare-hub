import { Link, useLocation } from "react-router-dom";
import {
  Navigation,
  History,
  ShieldCheck,
  ShieldAlert,
  Cpu,
  Gauge,
  Route,
  Truck,
  FileBarChart,
  Tv,
} from "lucide-react";
import { cn } from "@/lib/utils";

export function GpsNavHeader() {
  const location = useLocation();

  const links = [
    { to: "/gps/live-map", label: "Live Map", icon: Navigation },
    { to: "/gps/vehicles", label: "Tracked Fleet", icon: Truck },
    { to: "/gps/replay", label: "Route Replay", icon: History },
    { to: "/gps/odometer", label: "Odometer & PM", icon: Route },
    { to: "/gps/geofences", label: "Geofences", icon: ShieldCheck },
    { to: "/gps/alerts", label: "Alerts", icon: ShieldAlert },
    { to: "/gps/devices", label: "Trackers & Health", icon: Cpu },
    { to: "/gps/insights", label: "KPIs", icon: Gauge },
    { to: "/gps/reports", label: "Reports", icon: FileBarChart },
    { to: "/live", label: "Control TV", icon: Tv },
  ];

  return (
    <div className="flex items-center gap-1.5 border-b border-border pb-2.5 mb-3 shrink-0 overflow-x-auto text-xs">
      {links.map((link) => {
        const isActive =
          location.pathname === link.to ||
          (link.to === "/gps/live-map" && location.pathname === "/gps");
        const Icon = link.icon;
        return (
          <Link
            key={link.to}
            to={link.to}
            className={cn(
              "px-2.5 py-1.5 rounded-lg font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap",
              isActive
                ? "bg-primary text-primary-foreground font-semibold shadow-xs"
                : "text-muted-foreground hover:text-foreground hover:bg-muted"
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            {link.label}
          </Link>
        );
      })}
    </div>
  );
}
