import { lazy, Suspense } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "@/contexts/AuthContext";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { PageLoader } from "@/components/PageLoader";
import AppLayout from "@/components/AppLayout";
import { OfflineSyncManager } from "@/components/OfflineSyncManager";

const Home = lazy(() => import("./pages/Home"));
const Login = lazy(() => import("./pages/Login"));
const Signup = lazy(() => import("./pages/Signup"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const AcceptInvite = lazy(() => import("./pages/AcceptInvite"));
const DashboardRouter = lazy(() => import("./pages/DashboardRouter"));
const Admin = lazy(() => import("./pages/Admin"));
const Machines = lazy(() => import("./pages/Machines"));
const MachineDetail = lazy(() => import("./pages/MachineDetail"));
const Analytics = lazy(() => import("./pages/Analytics"));
const Settings = lazy(() => import("./pages/Settings"));
const WorkOrders = lazy(() => import("./pages/WorkOrders"));
const Inventory = lazy(() => import("./pages/Inventory"));
const InventoryDashboard = lazy(() => import("./pages/inventory/Dashboard"));
const InventoryLocations = lazy(() => import("./pages/inventory/Locations"));
const InventoryStock = lazy(() => import("./pages/inventory/Stock"));
const InventoryRequests = lazy(() => import("./pages/inventory/Requests"));
const InventoryMaterialRequestReceipt = lazy(() => import("./pages/inventory/MaterialRequestReceipt"));
const InventoryTransfers = lazy(() => import("./pages/inventory/Transfers"));
const InventoryCriticalSpares = lazy(() => import("./pages/inventory/CriticalSpares"));
const InventorySuppliers = lazy(() => import("./pages/inventory/Suppliers"));
const InventoryPurchaseRequests = lazy(() => import("./pages/inventory/PurchaseRequests"));
const InventoryPurchaseOrders = lazy(() => import("./pages/inventory/PurchaseOrders"));
const InventoryQuarantine = lazy(() => import("./pages/inventory/Quarantine"));
const InventoryProductionMaterials = lazy(() => import("./pages/inventory/ProductionMaterials"));
const InventoryStockCounts = lazy(() => import("./pages/inventory/StockCounts"));
const InventoryHistory = lazy(() => import("./pages/inventory/History"));
const InventoryReports = lazy(() => import("./pages/inventory/Reports"));
const InventoryReorder = lazy(() => import("./pages/inventory/Reorder"));
const FuelLogs = lazy(() => import("./pages/FuelLogs"));
const Documents = lazy(() => import("./pages/Documents"));
const PMSchedules = lazy(() => import("./pages/PMSchedules"));
const MaintenanceInspections = lazy(() => import("./pages/Inspections"));
const MeterReadings = lazy(() => import("./pages/MeterReadings"));
const MaintenanceCalendar = lazy(() => import("./pages/MaintenanceCalendar"));
const Downtime = lazy(() => import("./pages/Downtime"));
const ServiceHistory = lazy(() => import("./pages/ServiceHistory"));
const Team = lazy(() => import("./pages/Team"));
const MobileMachine = lazy(() => import("./pages/MobileMachine"));
const PreStartInspection = lazy(() => import("./pages/PreStartInspection"));
const InductionProgrammes = lazy(() => import("./pages/induction/InductionProgrammes"));
const InductionProgrammeDetail = lazy(() => import("./pages/induction/InductionProgrammeDetail"));
const InductionQuizEditor = lazy(() => import("./pages/induction/InductionQuizEditor"));
const InductionInductees = lazy(() => import("./pages/induction/InductionInductees"));
const InductionDashboard = lazy(() => import("./pages/induction/InductionDashboard"));
const InductionRun = lazy(() => import("./pages/induction/InductionRun"));
const InductionCertificate = lazy(() => import("./pages/induction/InductionCertificate"));
const InductionPublicRun = lazy(() => import("./pages/induction/InductionPublicRun"));
const Notifications = lazy(() => import("./pages/Notifications"));
const OEE = lazy(() => import("./pages/OEE"));
const Reports = lazy(() => import("./pages/Reports"));
const Safety = lazy(() => import("./pages/Safety"));
const RiskAssessments = lazy(() => import("./pages/safety/RiskAssessments"));
const SafetyInspections = lazy(() => import("./pages/safety/Inspections"));
const CorrectiveActions = lazy(() => import("./pages/safety/CorrectiveActions"));
const PPE = lazy(() => import("./pages/safety/PPE"));
const Contractors = lazy(() => import("./pages/safety/Contractors"));
const ContractorDetail = lazy(() => import("./pages/safety/ContractorDetail"));
const Competency = lazy(() => import("./pages/safety/Competency"));
const SafetyEquipment = lazy(() => import("./pages/safety/SafetyEquipment"));
const Certificates = lazy(() => import("./pages/safety/Certificates"));
const ControlledTools = lazy(() => import("./pages/safety/ControlledTools"));
const SafetyDocuments = lazy(() => import("./pages/safety/SafetyDocuments"));
const SafetyRules = lazy(() => import("./pages/safety/SafetyRules"));
const Quality = lazy(() => import("./pages/Quality"));
const Production = lazy(() => import("./pages/Production"));
const ProductionOverview = lazy(() => import("./pages/production/Overview"));
const ProductionPlanning = lazy(() => import("./pages/production/Planning"));
const ProductionOrders = lazy(() => import("./pages/production/Orders"));
const ProductionDowntime = lazy(() => import("./pages/production/Downtime"));
const ProductionMaterialWaste = lazy(() => import("./pages/production/MaterialWaste"));
const ProductionHistory = lazy(() => import("./pages/production/History"));
const ProductionAnalytics = lazy(() => import("./pages/production/Analytics"));
const ProductionLog = lazy(() => import("./pages/production/Log"));

const MaintenanceKPIs = lazy(() => import("./pages/MaintenanceKPIs"));
const Utilities = lazy(() => import("./pages/Utilities"));
const Live = lazy(() => import("./pages/Live"));
const LiveProduction = lazy(() => import("./pages/LiveProduction"));
const FactoryFloorLiveTV = lazy(() => import("./pages/production/FactoryFloorLiveTV"));
const Plant3DLayout = lazy(() => import("./pages/production/Plant3DLayout"));
const SafetyLiveTV = lazy(() => import("./pages/safety/SafetyLiveTV"));
const VendorRiskAssessmentPublic = lazy(() => import("./pages/safety/VendorRiskAssessmentPublic"));
const SafetyDepartmentGateway = lazy(() => import("./pages/safety/SafetyDepartmentGateway"));
const SafetySupervisorRadar = lazy(() => import("./pages/safety/SafetySupervisorRadar"));
const SafetyTeam = lazy(() => import("./pages/safety/SafetyTeam"));
const ContractorPortal = lazy(() => import("./pages/safety/ContractorPortal"));
const SafetyLeaderboard = lazy(() => import("./pages/safety/SafetyLeaderboard"));
const ChemicalRegistry = lazy(() => import("./pages/safety/ChemicalRegistry"));
const ChemicalDetailPublic = lazy(() => import("./pages/safety/ChemicalDetailPublic"));
const Vendors = lazy(() => import("./pages/Vendors"));
const WorkOrderPrint = lazy(() => import("./pages/WorkOrderPrint"));
const ChecklistTemplatePrint = lazy(() => import("./pages/ChecklistTemplatePrint"));
const TripReceiptPrint = lazy(() => import("./pages/fleet/TripReceiptPrint"));
const WorkOrderNew = lazy(() => import("./pages/WorkOrderNew"));
const WorkOrderDetail = lazy(() => import("./pages/WorkOrderDetail"));
const VendorDetail = lazy(() => import("./pages/VendorDetail"));
const ChecklistTemplates = lazy(() => import("./pages/ChecklistTemplates"));
const ChecklistTemplateDetail = lazy(() => import("./pages/ChecklistTemplateDetail"));
const ChecklistExecutionRun = lazy(() => import("./pages/ChecklistExecutionRun"));
const FaultReports = lazy(() => import("./pages/FaultReports"));
const Unsubscribe = lazy(() => import("./pages/Unsubscribe"));
const NotFound = lazy(() => import("./pages/NotFound"));
const Vehicles = lazy(() => import("./pages/fleet/Vehicles"));
const LiveFleetMap = lazy(() => import("./pages/fleet/LiveFleetMap"));
const GpsLiveMap = lazy(() => import("./pages/gps/GpsLiveMap"));
const GpsTripHistory = lazy(() => import("./pages/gps/GpsTripHistory"));
const GpsVehicles = lazy(() => import("./pages/gps/GpsVehicles"));
const GpsReports = lazy(() => import("./pages/gps/GpsReports"));
const GpsOdometer = lazy(() => import("./pages/gps/GpsOdometer"));
const GpsGeofences = lazy(() => import("./pages/gps/GpsGeofences"));
const GpsAlerts = lazy(() => import("./pages/gps/GpsAlerts"));
const GpsDevices = lazy(() => import("./pages/gps/GpsDevices"));
const GpsTelematicsKpis = lazy(() => import("./pages/gps/GpsTelematicsKpis"));
const CustomerLiveTrack = lazy(() => import("./pages/gps/CustomerLiveTrack"));
const FleetVehicleDetail = lazy(() => import("./pages/fleet/VehicleDetail"));
const Drivers = lazy(() => import("./pages/fleet/Drivers"));
const DriverProfilePrint = lazy(() => import("./pages/fleet/DriverProfilePrint"));
const FleetDocuments = lazy(() => import("./pages/fleet/FleetDocuments"));
const FleetTechnicians = lazy(() => import("./pages/fleet/Technicians"));
const Trips = lazy(() => import("./pages/fleet/Trips"));
const FleetCustomers = lazy(() => import("./pages/fleet/FleetCustomers"));
const CustomerOrderRequest = lazy(() => import("./pages/fleet/CustomerOrderRequest"));
const Tyres = lazy(() => import("./pages/fleet/Tyres"));
const FleetInspections = lazy(() => import("./pages/fleet/Inspections"));
const FleetInsights = lazy(() => import("./pages/fleet/FleetInsights"));
const FleetApprovals = lazy(() => import("./pages/fleet/Approvals"));
const WorkshopDashboard = lazy(() => import("./pages/fleet/WorkshopDashboard"));
const ProcurementDashboard = lazy(() => import("./pages/fleet/ProcurementDashboard"));
const ExecutiveReports = lazy(() => import("./pages/fleet/ExecutiveReports"));
const DriverPortal = lazy(() => import("./pages/fleet/DriverPortal"));
const FieldAppHub = lazy(() => import("./pages/fleet/FieldAppHub"));
const FuelRequisition = lazy(() => import("./pages/fleet/FuelRequisition"));
const FuelAccounts = lazy(() => import("./pages/fleet/FuelAccounts"));
const GarageCustomers = lazy(() => import("./pages/garage/Customers"));
const GarageVehicles = lazy(() => import("./pages/garage/Vehicles"));
const GarageVehicleDetail = lazy(() => import("./pages/garage/VehicleDetail"));
const GarageJobs = lazy(() => import("./pages/garage/Jobs"));
const GarageJobDetail = lazy(() => import("./pages/garage/JobDetail"));
const GarageMechanics = lazy(() => import("./pages/garage/Mechanics"));
const GarageInvoices = lazy(() => import("./pages/garage/Invoices"));
const GaragePayments = lazy(() => import("./pages/garage/Payments"));
const GarageInventory = lazy(() => import("./pages/garage/Inventory"));
const GarageSuppliers = lazy(() => import("./pages/garage/Suppliers"));
const GarageCalendar = lazy(() => import("./pages/garage/Calendar"));
const GarageReminders = lazy(() => import("./pages/garage/Reminders"));
const GarageReports = lazy(() => import("./pages/garage/Reports"));
const GarageEstimates = lazy(() => import("./pages/garage/Estimates"));
const GarageEstimatePrint = lazy(() => import("./pages/garage/EstimatePrint"));
const GarageInvoicePrint = lazy(() => import("./pages/garage/InvoicePrint"));
const GarageJobStatusPublic = lazy(() => import("./pages/garage/JobStatusPublic"));
const GarageDashboard = lazy(() => import("./pages/garage/GarageDashboard"));
const GarageIntakePrint = lazy(() => import("./pages/garage/IntakePrint"));

const IntegrationsLayout = lazy(() => import("./pages/integrations/IntegrationsLayout"));
const IntegrationsMarketplace = lazy(() => import("./pages/integrations/IntegrationsMarketplace"));
const Accounting = lazy(() => import("./pages/accounting/Accounting"));
const AccountantReceiptPrint = lazy(() => import("./pages/accounting/AccountantReceiptPrint"));
const ConnectedSystems = lazy(() => import("./pages/integrations/ConnectedSystems"));
const DataMappingView = lazy(() => import("./pages/integrations/DataMappingView"));
const SyncJobsView = lazy(() => import("./pages/integrations/SyncJobsView"));
const SyncHistoryView = lazy(() => import("./pages/integrations/SyncHistoryView"));
const ErrorCenterView = lazy(() => import("./pages/integrations/ErrorCenterView"));
const WebhooksView = lazy(() => import("./pages/integrations/WebhooksView"));
const CredentialsVaultView = lazy(() => import("./pages/integrations/CredentialsVaultView"));
const IntegrationSettingsView = lazy(() => import("./pages/integrations/IntegrationSettingsView"));
const BlogList = lazy(() => import("./pages/blog/BlogList"));
const BlogPostDetail = lazy(() => import("./pages/blog/BlogPostDetail"));
const BlogManage = lazy(() => import("./pages/blog/BlogManage"));

const FinanceOverview = lazy(() => import("./pages/finance/FinanceOverview"));
const FinanceRouter = lazy(() => import("./pages/finance/FinanceRouter"));
const ProductionCosting = lazy(() => import("./pages/finance/manufacturing/ProductionCosting"));
const MachineMaintenanceCosts = lazy(() => import("./pages/finance/manufacturing/MachineMaintenanceCosts"));
const InventoryValuation = lazy(() => import("./pages/finance/manufacturing/InventoryValuation"));
const FinanceExpenses = lazy(() => import("./pages/finance/FinanceExpenses"));
const FinanceFuel = lazy(() => import("./pages/finance/FinanceFuel"));
const FinanceTrips = lazy(() => import("./pages/finance/FinanceTrips"));
const FinanceInvoices = lazy(() => import("./pages/finance/FinanceInvoices"));
const FinanceBudgeting = lazy(() => import("./pages/finance/FinanceBudgeting"));
const FinancePayroll = lazy(() => import("./pages/finance/FinancePayroll").then(m => ({ default: m.FinancePayroll })));
const FinanceSuppliers = lazy(() => import("./pages/finance/FinanceSuppliers"));
const FinanceApAr = lazy(() => import("./pages/finance/FinanceApAr"));
const FinanceCashFlow = lazy(() => import("./pages/finance/FinanceCashFlow"));
const FinanceVehicleProfitability = lazy(() => import("./pages/finance/FinanceVehicleProfitability"));
const FinanceReports = lazy(() => import("./pages/finance/FinanceReports"));

const HrDashboard = lazy(() => import("./pages/hr/HrDashboard"));
const HrEmployeeProfilePrint = lazy(() => import("./pages/hr/HrEmployeeProfilePrint"));
const HrLeaveApplicationPrint = lazy(() => import("./pages/hr/HrLeaveApplicationPrint"));
const HrProbationEvaluationPrint = lazy(() => import("./pages/hr/HrProbationEvaluationPrint"));
const HrLoanApplicationPrint = lazy(() => import("./pages/hr/HrLoanApplicationPrint"));

import { isNetworkError } from "@/lib/offlineQueue";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => {
        if (isNetworkError(error) || (typeof navigator !== "undefined" && !navigator.onLine)) {
          return false;
        }
        return failureCount < 2;
      },
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
    },
    mutations: {
      retry: (failureCount, error) => {
        if (isNetworkError(error) || (typeof navigator !== "undefined" && !navigator.onLine)) {
          return false;
        }
        return failureCount < 1;
      },
    },
  },
});

const App = () => (
  <ErrorBoundary>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Sonner position="top-right" richColors />
        <OfflineSyncManager />
        <BrowserRouter>
          <AuthProvider>
            <Suspense fallback={<PageLoader />}>
              <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/login" element={<Login />} />
                <Route path="/signup" element={<Signup />} />
                <Route path="/forgot-password" element={<ForgotPassword />} />
                <Route path="/reset-password" element={<ResetPassword />} />
                <Route path="/accept-invite/:token" element={<AcceptInvite />} />
                <Route path="/m/:id" element={<MobileMachine />} />
                <Route path="/m/:id/inspect" element={<PreStartInspection />} />
                <Route path="/driver" element={<DriverPortal />} />
                <Route path="/work-orders/:id/print" element={<WorkOrderPrint />} />
                <Route path="/checklist-templates/:id/print" element={<ChecklistTemplatePrint />} />
                <Route path="/fleet/trips/:id/receipt" element={<TripReceiptPrint />} />
                <Route path="/fleet/drivers/:id/print" element={<DriverProfilePrint />} />
                <Route path="/accounting/receipts/:id/print" element={<AccountantReceiptPrint />} />
                <Route path="/hr/employees/:id/print" element={<HrEmployeeProfilePrint />} />
                <Route path="/hr/leave/:id/print" element={<HrLeaveApplicationPrint />} />
                <Route path="/hr/probation/:id/print" element={<HrProbationEvaluationPrint />} />
                <Route path="/hr/loans/:id/print" element={<HrLoanApplicationPrint />} />
                <Route path="/induction/run/:recordId" element={<InductionRun />} />
                <Route path="/induction/certificate/:recordId" element={<InductionCertificate />} />
                <Route path="/induction/qr/:programmeId" element={<InductionPublicRun />} />
                <Route path="/g/:jobId" element={<GarageJobStatusPublic />} />
                <Route path="/live" element={<Live />} />
                <Route path="/live/production" element={<LiveProduction />} />
                <Route path="/factory/live-tv" element={<FactoryFloorLiveTV />} />
                <Route path="/production/live-tv" element={<FactoryFloorLiveTV />} />
                <Route path="/production/3d-plant" element={<Plant3DLayout />} />
                <Route path="/factory-floor-live" element={<Plant3DLayout />} />
                <Route path="/safety/live-tv" element={<SafetyLiveTV />} />
                <Route path="/safety/gateway" element={<SafetyDepartmentGateway />} />
                <Route path="/safety/gateway/:orgId" element={<SafetyDepartmentGateway />} />
                <Route path="/safety/chemical/:id" element={<ChemicalDetailPublic />} />
                <Route path="/safety/qr-rams" element={<VendorRiskAssessmentPublic />} />
                <Route path="/safety/qr-rams/:orgId" element={<VendorRiskAssessmentPublic />} />
                <Route path="/blog" element={<BlogList />} />
                <Route path="/blog/:slug" element={<BlogPostDetail />} />
                <Route path="/unsubscribe" element={<Unsubscribe />} />
                <Route path="/track/:vehicleId" element={<CustomerLiveTrack />} />
                <Route path="/t/:vehicleId" element={<CustomerLiveTrack />} />
                <Route element={<AppLayout />}>
                  <Route path="/dashboard" element={<DashboardRouter />} />
                  {/* MachineCare GPS Tracking (Standalone Suite) */}
                  <Route path="/gps" element={<GpsLiveMap />} />
                  <Route path="/gps/live-map" element={<GpsLiveMap />} />
                  <Route path="/gps/replay" element={<GpsTripHistory />} />
                  <Route path="/gps/odometer" element={<GpsOdometer />} />
                  <Route path="/gps/geofences" element={<GpsGeofences />} />
                  <Route path="/gps/alerts" element={<GpsAlerts />} />
                  <Route path="/gps/devices" element={<GpsDevices />} />
                  <Route path="/gps/vehicles" element={<GpsVehicles />} />
                  <Route path="/gps/insights" element={<GpsTelematicsKpis />} />
                  <Route path="/gps/reports" element={<GpsReports />} />

                  {/* Fleet & Logistics Operations */}
                  <Route path="/fleet/live-map" element={<LiveFleetMap />} />
                  <Route path="/fleet/vehicles" element={<Vehicles />} />
                  <Route path="/fleet/vehicles/:id" element={<FleetVehicleDetail />} />
                  <Route path="/fleet/drivers" element={<Drivers />} />
                  <Route path="/fleet/trips" element={<Trips />} />
                  <Route path="/fleet/customers" element={<FleetCustomers />} />
                  <Route path="/fleet/customer-order-requests" element={<CustomerOrderRequest />} />
                  <Route path="/fleet/fuel-requisition" element={<FuelRequisition />} />
                  <Route path="/fleet/fuel-accounts" element={<FuelAccounts />} />
                  <Route path="/fleet/approvals" element={<FleetApprovals />} />
                  <Route path="/fleet/workshop" element={<WorkshopDashboard />} />
                  <Route path="/fleet/procurement" element={<ProcurementDashboard />} />
                  <Route path="/fleet/reports" element={<ExecutiveReports />} />
                  <Route path="/fleet/documents" element={<FleetDocuments />} />
                  <Route path="/fleet/technicians" element={<FleetTechnicians />} />
                  <Route path="/maintenance/technicians" element={<FleetTechnicians />} />
                  <Route path="/fleet/tyres" element={<Tyres />} />
                  <Route path="/fleet/inspections" element={<FleetInspections />} />
                  <Route path="/fleet/insights" element={<FleetInsights />} />
                  <Route path="/field-app" element={<FieldAppHub />} />
                  <Route path="/fleet/mobile-app" element={<FieldAppHub />} />
                  <Route path="/garage" element={<GarageDashboard />} />
                  <Route path="/garage/dashboard" element={<GarageDashboard />} />
                  <Route path="/garage/customers" element={<GarageCustomers />} />
                  <Route path="/garage/vehicles" element={<GarageVehicles />} />
                  <Route path="/garage/vehicles/:id" element={<GarageVehicleDetail />} />
                  <Route path="/garage/jobs" element={<GarageJobs />} />
                  <Route path="/garage/jobs/:id" element={<GarageJobDetail />} />
                  <Route path="/garage/jobs/:id/intake-print" element={<GarageIntakePrint />} />
                  <Route path="/garage/calendar" element={<GarageCalendar />} />
                  <Route path="/garage/reminders" element={<GarageReminders />} />
                  <Route path="/garage/estimates" element={<GarageEstimates />} />
                  <Route path="/garage/estimates/:id/print" element={<GarageEstimatePrint />} />
                  <Route path="/garage/invoices" element={<GarageInvoices />} />
                  <Route path="/garage/invoices/:id/print" element={<GarageInvoicePrint />} />
                  <Route path="/garage/payments" element={<GaragePayments />} />
                  <Route path="/garage/inventory" element={<GarageInventory />} />
                  <Route path="/garage/suppliers" element={<GarageSuppliers />} />
                  <Route path="/garage/mechanics" element={<GarageMechanics />} />
                  <Route path="/garage/reports" element={<GarageReports />} />
                  <Route path="/machines" element={<Machines />} />
                  <Route path="/machines/:id" element={<MachineDetail />} />
                  <Route path="/work-orders" element={<WorkOrders />} />
                  <Route path="/work-orders/new" element={<WorkOrderNew />} />
                  <Route path="/work-orders/:id" element={<WorkOrderDetail />} />
                  <Route path="/fault-reports" element={<FaultReports />} />
                  <Route path="/checklist-templates" element={<ChecklistTemplates />} />
                  <Route path="/checklist-templates/:id" element={<ChecklistTemplateDetail />} />
                  <Route path="/inspections/:id" element={<ChecklistExecutionRun />} />
                  <Route path="/vendors" element={<Vendors />} />
                  <Route path="/vendors/:id" element={<VendorDetail />} />
                  <Route path="/notifications" element={<Notifications />} />
                  <Route path="/oee" element={<OEE />} />
                  <Route path="/reports" element={<Reports />} />
                  <Route path="/safety" element={<Safety />} />
                  <Route path="/safety/leaderboard" element={<SafetyLeaderboard />} />
                  <Route path="/safety/chemicals" element={<ChemicalRegistry />} />
                  <Route path="/safety/supervisor-radar" element={<SafetySupervisorRadar />} />
                  <Route path="/safety/team" element={<SafetyTeam />} />
                  <Route path="/contractor/portal" element={<ContractorPortal />} />
                  <Route path="/safety/risk-assessments" element={<RiskAssessments />} />
                  <Route path="/safety/inspections" element={<SafetyInspections />} />
                  <Route path="/safety/corrective-actions" element={<CorrectiveActions />} />
                  <Route path="/safety/ppe" element={<PPE />} />
                  <Route path="/safety/contractors" element={<Contractors />} />
                  <Route path="/safety/contractors/:id" element={<ContractorDetail />} />
                  <Route path="/safety/contractors/:id/portal" element={<ContractorPortal />} />
                  <Route path="/safety/competency" element={<Competency />} />
                  <Route path="/safety/equipment" element={<SafetyEquipment />} />
                  <Route path="/safety/certificates" element={<Certificates />} />
                  <Route path="/safety/controlled-tools" element={<ControlledTools />} />
                  <Route path="/safety/documents" element={<SafetyDocuments />} />
                  <Route path="/safety/rules" element={<SafetyRules />} />
                  <Route path="/quality" element={<Quality />} />
                  <Route path="/production" element={<Production />} />
                  <Route path="/production/3d-plant" element={<Plant3DLayout />} />
                  <Route path="/factory-floor-live" element={<Plant3DLayout />} />
                  <Route path="/production/overview" element={<ProductionOverview />} />
                  <Route path="/production/planning" element={<ProductionPlanning />} />
                  <Route path="/production/orders" element={<ProductionOrders />} />
                  <Route path="/production/downtime" element={<ProductionDowntime />} />
                  <Route path="/production/material-waste" element={<ProductionMaterialWaste />} />
                  <Route path="/production/history" element={<ProductionHistory />} />
                  <Route path="/production/analytics" element={<ProductionAnalytics />} />
                  <Route path="/production/log" element={<ProductionLog />} />

                  <Route path="/maintenance-kpis" element={<MaintenanceKPIs />} />
                  <Route path="/utilities" element={<Utilities />} />
                  <Route path="/accounting" element={<Accounting />} />
                  <Route path="/inventory" element={<InventoryDashboard />} />
                  <Route path="/inventory/items" element={<Inventory />} />
                  <Route path="/inventory/stock" element={<InventoryStock />} />
                  <Route path="/inventory/locations" element={<InventoryLocations />} />
                  <Route path="/inventory/requests" element={<InventoryRequests />} />
                  <Route path="/inventory/requests/:id/receipt" element={<InventoryMaterialRequestReceipt />} />
                  <Route path="/inventory/transfers" element={<InventoryTransfers />} />
                  <Route path="/inventory/critical-spares" element={<InventoryCriticalSpares />} />
                  <Route path="/inventory/suppliers" element={<InventorySuppliers />} />
                  <Route path="/inventory/purchase-requests" element={<InventoryPurchaseRequests />} />
                  <Route path="/inventory/purchase-orders" element={<InventoryPurchaseOrders />} />
                  <Route path="/inventory/quarantine" element={<InventoryQuarantine />} />
                  <Route path="/inventory/production-materials" element={<InventoryProductionMaterials />} />
                  <Route path="/inventory/stock-counts" element={<InventoryStockCounts />} />
                  <Route path="/inventory/history" element={<InventoryHistory />} />
                  <Route path="/inventory/reports" element={<InventoryReports />} />
                  <Route path="/inventory/reorder" element={<InventoryReorder />} />
                  {/* Finance & Commercial Operations */}
                  <Route path="/finance" element={<FinanceRouter />} />
                  <Route path="/finance/production-costing" element={<ProductionCosting />} />
                  <Route path="/finance/maintenance-costs" element={<MachineMaintenanceCosts />} />
                  <Route path="/finance/inventory-valuation" element={<InventoryValuation />} />
                  <Route path="/finance/expenses" element={<FinanceExpenses />} />
                  <Route path="/finance/fuel" element={<FinanceFuel />} />
                  <Route path="/finance/trips" element={<FinanceTrips />} />
                  <Route path="/finance/invoices" element={<FinanceInvoices />} />
                  <Route path="/finance/budgeting" element={<FinanceBudgeting />} />
                  <Route path="/finance/payroll" element={<FinancePayroll />} />
                  <Route path="/finance/suppliers" element={<FinanceSuppliers />} />
                  <Route path="/finance/ap-ar" element={<FinanceApAr />} />
                  <Route path="/finance/cash-flow" element={<FinanceCashFlow />} />
                  <Route path="/finance/vehicle-profitability" element={<FinanceVehicleProfitability />} />
                  <Route path="/finance/reports" element={<FinanceReports />} />
                  <Route path="/fuel" element={<FuelLogs />} />
                  <Route path="/documents" element={<Documents />} />
                  <Route path="/maintenance/schedules" element={<PMSchedules />} />
                  <Route path="/maintenance/inspections" element={<MaintenanceInspections />} />
                  <Route path="/inspections" element={<MaintenanceInspections />} />
                  <Route path="/maintenance/meter-readings" element={<MeterReadings />} />
                  <Route path="/maintenance/calendar" element={<MaintenanceCalendar />} />
                  <Route path="/maintenance/downtime" element={<Downtime />} />
                  <Route path="/maintenance/history" element={<ServiceHistory />} />
                  {/* Human Resources Department */}
                  <Route path="/hr" element={<HrDashboard />} />
                  <Route path="/team" element={<Team />} />
                  <Route path="/induction/dashboard" element={<InductionDashboard />} />
                  <Route path="/induction/programmes" element={<InductionProgrammes />} />
                  <Route path="/induction/programmes/:id" element={<InductionProgrammeDetail />} />
                  <Route path="/induction/programmes/:id/modules/:moduleId/quiz" element={<InductionQuizEditor />} />
                  <Route path="/induction/inductees" element={<InductionInductees />} />
                  <Route path="/analytics" element={<Analytics />} />
                  <Route path="/settings" element={<Settings />} />
                  <Route path="/integrations" element={<IntegrationsLayout />}>
                    <Route index element={<IntegrationsMarketplace />} />
                    <Route path="connected" element={<ConnectedSystems />} />
                    <Route path="mapping" element={<DataMappingView />} />
                    <Route path="jobs" element={<SyncJobsView />} />
                    <Route path="history" element={<SyncHistoryView />} />
                    <Route path="errors" element={<ErrorCenterView />} />
                    <Route path="webhooks" element={<WebhooksView />} />
                    <Route path="credentials" element={<CredentialsVaultView />} />
                    <Route path="settings" element={<IntegrationSettingsView />} />
                  </Route>
                  <Route path="/admin" element={<Admin />} />
                  <Route path="/blog/manage" element={<BlogManage />} />
                </Route>
                <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
          </AuthProvider>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  </ErrorBoundary>
);

export default App;
