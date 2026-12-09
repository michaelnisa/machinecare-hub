import { lazy, Suspense, useEffect } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useUserRole } from "@/hooks/useUserRole";
import { resolveDepartmentScope } from "@/core/permissions/usePermissions";
import { isPlatformAdmin } from "@/lib/admin";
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
const ProcurementDashboard = lazy(() => import("@/pages/fleet/ProcurementDashboard"));
const InventoryDashboard = lazy(() => import("@/pages/inventory/Dashboard"));
const FuelRequisition = lazy(() => import("@/pages/fleet/FuelRequisition"));

export default function DashboardRouter() {
  const { user, organisation, profile } = useAuth();
  const { departmentScope } = useUserRole();
  const { isFleet, isGarage, isManufacturing, isGpsTracking } = useFeatureFlags();

  useEffect(() => {
    if (isLogistixwareAccount(organisation)) {
      purgeLogistixwareMockData(organisation?.id);
    }
  }, [organisation]);

  const enabledMods = organisation?.enabled_modules;
  const scope = departmentScope;
  const industry = organisation?.industry_profile;
  const isFleetMode = isFleet || industry === "fleet_logistics";

  // 1. Safety & Journey Management department or safety-only subscription
  if (scope === "safety" || (enabledMods?.length === 1 && enabledMods[0] === "safety")) {
    return <Safety />;
  }

  // 1.5. HR Department defaults immediately to HR Hub
  if (scope === "hr") {
    return (
      <Suspense fallback={<PageLoader />}>
        <HrDashboard />
      </Suspense>
    );
  }

  // 1.6. Finance & Accounts defaults immediately to Financial Overview
  if (scope === "finance") {
    return (
      <Suspense fallback={<PageLoader />}>
        <FinanceOverview />
      </Suspense>
    );
  }

  // 1.7. Stores & Spare Parts defaults to Stores Inventory Dashboard
  if (scope === "stores") {
    return (
      <Suspense fallback={<PageLoader />}>
        <InventoryDashboard />
      </Suspense>
    );
  }

  // 1.8. Procurement & Sourcing defaults to Procurement Dashboard
  if (scope === "procurement") {
    return (
      <Suspense fallback={<PageLoader />}>
        <ProcurementDashboard />
      </Suspense>
    );
  }

  // 1.85. Fuel Requisition Department defaults directly to Fuel Requisitions
  if (scope === "fuel_requisition") {
    return (
      <Suspense fallback={<PageLoader />}>
        <FuelRequisition />
      </Suspense>
    );
  }

  // 1.9. Fleet Operations Manager & Dispatch default to Fleet Dashboard
  if (scope === "fleet_manager" || scope === "fleet_operations") {
    return isFleetMode ? <FleetDashboard /> : <Dashboard />;
  }

  // 1.10. Workshop & Maintenance defaults to Workshop Dashboard in Fleet mode
  if (scope === "workshop") {
    if (isFleetMode) {
      return (
        <Suspense fallback={<PageLoader />}>
          <WorkshopDashboard />
        </Suspense>
      );
    }
    return <Dashboard />;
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
