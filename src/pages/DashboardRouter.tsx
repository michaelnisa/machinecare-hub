import { lazy, Suspense, useEffect } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useUserRole } from "@/hooks/useUserRole";
import { useFeatureFlags } from "@/platform/feature_flags/useFeatureFlags";
import { isLogistixwareAccount, purgeLogistixwareMockData } from "@/services/customerService";
import Dashboard from "@/pages/Dashboard";
import FleetDashboard from "@/pages/fleet/FleetDashboard";
import GarageDashboard from "@/pages/garage/GarageDashboard";
import Safety from "@/pages/Safety";
import ProductionOverview from "@/pages/production/Overview";
import GpsLiveMap from "@/pages/gps/GpsLiveMap";
import { PageLoader } from "@/components/PageLoader";

const HrDashboard = lazy(() => import("@/pages/hr/HrDashboard"));
const FinanceOverview = lazy(() => import("@/pages/finance/FinanceOverview"));
const WorkshopDashboard = lazy(() => import("@/pages/fleet/WorkshopDashboard"));
const InventoryDashboard = lazy(() => import("@/pages/inventory/Dashboard"));

export default function DashboardRouter() {
  const { user, organisation, profile } = useAuth();
  const { role, isOwner, isManager, isHr, isAccountant } = useUserRole();
  const { isFleet, isGarage, isManufacturing, isGpsTracking } = useFeatureFlags();

  useEffect(() => {
    if (isLogistixwareAccount(organisation)) {
      purgeLogistixwareMockData(organisation?.id);
    }
  }, [organisation]);

  const enabledMods = organisation?.enabled_modules;
  const dept = (profile?.department || (user?.user_metadata?.department as string) || "").toLowerCase().trim();
  const isSafetyDept = dept === "safety";
  const isHrRole = (isHr || role === "hr" || dept === "hr" || dept.includes("human resource")) && !isOwner;
  const isAccountantRole = (isAccountant || role === "accountant" || dept === "finance" || dept === "accounting" || dept.includes("account")) && !isOwner && !isHrRole;
  const isTechnicianRole = (role === "technician" || dept === "workshop" || dept === "mechanic") && !isOwner && !isHrRole && !isAccountantRole;
  const isStoresRole = (dept === "stores" || dept === "inventory" || dept.includes("spare part") || dept.includes("store")) && !isOwner && !isManager && !isHrRole && !isAccountantRole;
  const isDispatcherRole = (role === "viewer" || dept === "dispatch" || dept === "fleet operations & dispatch" || dept.includes("dispatch")) && !isOwner && !isManager && !isHrRole && !isAccountantRole;
  const industry = organisation?.industry_profile;

  // 1. Safety department user or safety-only module subscription
  if (isSafetyDept || (enabledMods?.length === 1 && enabledMods[0] === "safety")) {
    return <Safety />;
  }

  // 1.5. HR Role or HR Department user defaults immediately to HR Hub
  if (isHrRole) {
    return (
      <Suspense fallback={<PageLoader />}>
        <HrDashboard />
      </Suspense>
    );
  }

  // 1.6. Accountant or Finance Department user defaults immediately to Financial Overview
  if (isAccountantRole) {
    return (
      <Suspense fallback={<PageLoader />}>
        <FinanceOverview />
      </Suspense>
    );
  }

  // 1.7. Workshop Technician defaults immediately to Workshop Dashboard
  if (isTechnicianRole) {
    return (
      <Suspense fallback={<PageLoader />}>
        <WorkshopDashboard />
      </Suspense>
    );
  }

  // 1.8. Stores & Spare Parts specialist defaults to Stores Inventory Dashboard
  if (isStoresRole) {
    return (
      <Suspense fallback={<PageLoader />}>
        <InventoryDashboard />
      </Suspense>
    );
  }

  // 1.9. Fleet Dispatcher defaults to Fleet Dashboard
  if (isDispatcherRole) {
    return <FleetDashboard />;
  }

  // 2. MachineCare GPS Tracking independent profile resolution
  if (
    isGpsTracking ||
    industry === "gps_tracking" ||
    (organisation?.industry?.toLowerCase() === "gps_tracking" &&
      industry !== "manufacturing" &&
      industry !== "fleet_logistics" &&
      industry !== "garage" &&
      industry !== "mixed") ||
    (enabledMods?.length === 1 && enabledMods.includes("gps_tracking"))
  ) {
    return <GpsLiveMap />;
  }

  // 3. Mixed Operations profile routes directly to Master Dashboard
  if (industry === "mixed") {
    return <Dashboard />;
  }

  // 4. Manufacturing profile resolution
  if (industry === "manufacturing" || isManufacturing) {
    return <Dashboard />;
  }

  // 5. Direct Industry Profile resolution (Fleet & Logistics defaults immediately to FleetDashboard)
  if (industry === "fleet_logistics" || isFleet) {
    return <FleetDashboard />;
  }

  // 6. Garage & Workshop profile resolution
  if (industry === "garage" || isGarage) {
    return <GarageDashboard />;
  }

  // 4. Specific module-based routing for modular configurations
  if (enabledMods && Array.isArray(enabledMods) && enabledMods.length > 0) {
    if (enabledMods.includes("production") && !enabledMods.includes("maintenance")) {
      return <ProductionOverview />;
    }
    if (enabledMods.includes("fleet") && !enabledMods.includes("production") && !enabledMods.includes("maintenance")) {
      return <FleetDashboard />;
    }
    if (enabledMods.includes("workshop") && !enabledMods.includes("production") && !enabledMods.includes("maintenance")) {
      return <GarageDashboard />;
    }
  }

  return <Dashboard />;
}
