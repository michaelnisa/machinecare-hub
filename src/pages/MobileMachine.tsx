import { useEffect, useMemo, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { CoverImage } from "@/components/CoverImage";
import { CompanyBrandLogo } from "@/components/CompanyBrandLogo";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { PageLoader } from "@/components/PageLoader";
import { Wrench, ArrowRight, AlertTriangle, Gauge, Fuel, BookOpen, ClipboardList, LogIn, CheckCircle2, ClipboardCheck, Route, Siren, AlertOctagon, Receipt, DollarSign, ShieldCheck, ChevronDown, Car, Building2, Camera, Plus, User, UserCheck, LogOut, Banknote, Truck, RefreshCw, Clock, XCircle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { ServiceLogDialog } from "@/components/ServiceLogDialog";
import { UpdateReadingDialog } from "@/components/UpdateReadingDialog";
import { QuickFuelDialog } from "@/components/QuickFuelDialog";
import { QuickStartTripDialog } from "@/components/QuickStartTripDialog";
import { StartInspectionDialog } from "@/components/StartInspectionDialog";
import { TripExpenseDialog } from "@/components/TripExpenseDialog";
import { TripExpensesListDialog } from "@/components/TripExpensesListDialog";
import { Badge } from "@/components/ui/badge";
import { formatMoney } from "@/lib/format";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useI18n } from "@/i18n/I18nProvider";
import { toast } from "sonner";
import { format } from "date-fns";
import { enqueue, looksOffline } from "@/lib/offlineQueue";
import { parseCargoMeta } from "@/lib/fleet-metadata";
import DriverSignInModal, {
  getActiveDriverSession,
  clearActiveDriverSession,
  type ActiveDriverSession,
} from "@/components/fleet/DriverSignInModal";
import { DriverMoneyRequestDialog } from "@/components/fleet/DriverMoneyRequestDialog";
import {
  getSavedQrMoneyStubs,
  refreshQrMoneyStubsStatus,
  getDriverMoneyCategoryLabel,
  type DriverMoneyRequestReceiptStub,
} from "@/services/driverMoneyRequestService";

const STATUS_COLORS: Record<string, string> = {
  active: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  maintenance: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  inactive: "bg-muted text-muted-foreground",
  retired: "bg-muted text-muted-foreground",
};

const T = {
  en: {
    notFound: "Machine not found.",
    org: "Organisation",
    reg: "Reg",
    sn: "S/N",
    hours: "Current hours",
    reportFault: "Report a fault",
    yourName: "Your name",
    yourPhone: "Phone number",
    whatHappened: "What happened?",
    severity: "How serious is it?",
    severityMinor: "Minor",
    severityMajor: "Major",
    severityCritical: "Critical — machine unsafe/unusable",
    addPhoto: "Add a photo (optional)",
    submit: "Submit report",
    submitted: "Thanks — your report has been sent to the maintenance team.",
    savedOffline: "No connection right now — saved on this device and will send automatically once you're back online.",
    signInPrompt: "Sign in to access more actions",
    signIn: "Sign in",
    logService: "Log a service",
    updateReading: "Update hours / km",
    logFuel: "Log fuel",
    myWOs: "My open work orders",
    recentHistory: "Recent history",
    knowledge: "Knowledge base",
    start: "Start",
    complete: "Complete",
    full: "Open full machine details",
    requireFields: "Please fill in your name, phone and a short description.",
    submitting: "Sending…",
    started: "Marked in progress",
    completed: "Marked complete",
    quickInspect: "Quick inspection",
    startTrip: "Start trip",
    reportAccident: "Report an accident/incident",
    incidentType: "What kind of incident?",
    incidentAccident: "Accident",
    incidentInjury: "Injury",
    incidentNearMiss: "Near miss",
    incidentPropertyDamage: "Property damage",
    incidentEnvironmental: "Environmental",
    whoWasInvolved: "Who was involved? (optional)",
    whereItHappened: "Where did it happen? (optional)",
    accidentSubmitted: "Thanks — this has been reported to the safety team immediately.",
    activeTripTitle: "Active Trip & Driver Costs",
    noActiveTrip: "No active trip in progress for this vehicle.",
    tripRoute: "Route",
    driver: "Driver",
    fuelCost: "Fuel cost",
    finesCost: "Traffic fines",
    receiptsCost: "Receipts & other",
    totalTripCost: "Total Driver Cost Used",
    uploadFine: "Upload Traffic Fine",
    uploadReceipt: "Upload Receipt",
    addCostFine: "Add Cost / Fine",
    viewExpenses: "View Trip Expenses",
    activeDriverLabel: "On Duty",
    whoIsDriving: "Driving this vehicle or trailer?",
    driverCheckInPrompt: "Tap to identify as active driver",
    driverSignInBtn: "Driver Check-In",
    changeDriver: "Change",
    openDriverPortal: "Driver Portal",
    chooseOption: "Choose what you want to do",
    askForMoney: "Ask for Money",
    askForMoneySub: "Request safari float, breakdown cash, or road expense",
    askForMoneyBadge: "Cash / M-Pesa",
    myMoneyRequests: "Your Money Requests",
  },
  sw: {
    notFound: "Mashine haijapatikana.",
    org: "Shirika",
    reg: "Namba",
    sn: "Nambari ya kifaa",
    hours: "Masaa ya sasa",
    reportFault: "Ripoti tatizo",
    yourName: "Jina lako",
    yourPhone: "Nambari ya simu",
    whatHappened: "Ni nini kimetokea?",
    severity: "Ni kali kiasi gani?",
    severityMinor: "Ndogo",
    severityMajor: "Kubwa",
    severityCritical: "Hatari — mashine si salama/haifanyi kazi",
    addPhoto: "Ongeza picha (hiari)",
    submit: "Tuma ripoti",
    submitted: "Asante — ripoti yako imetumwa kwa timu ya matengenezo.",
    savedOffline: "Hakuna mtandao kwa sasa — imehifadhiwa kwenye kifaa hiki na itatumwa mtandao ukirudi.",
    signInPrompt: "Ingia ili kupata huduma zaidi",
    signIn: "Ingia",
    logService: "Andika huduma",
    updateReading: "Sasisha masaa / km",
    logFuel: "Andika mafuta",
    myWOs: "Kazi zangu zilizo wazi",
    recentHistory: "Historia ya hivi karibuni",
    knowledge: "Maarifa",
    start: "Anza",
    complete: "Maliza",
    full: "Fungua taarifa kamili ya mashine",
    requireFields: "Tafadhali jaza jina lako, simu na maelezo mafupi.",
    submitting: "Inatuma…",
    started: "Imeanzishwa",
    completed: "Imekamilika",
    quickInspect: "Ukaguzi wa haraka",
    startTrip: "Anza safari",
    reportAccident: "Ripoti ajali/tukio",
    incidentType: "Ni tukio la aina gani?",
    incidentAccident: "Ajali",
    incidentInjury: "Jeraha",
    incidentNearMiss: "Karibu kutokea",
    incidentPropertyDamage: "Uharibifu wa mali",
    incidentEnvironmental: "Kimazingira",
    whoWasInvolved: "Nani alihusika? (hiari)",
    whereItHappened: "Ilitokea wapi? (hiari)",
    accidentSubmitted: "Asante — hii imeripotiwa kwa timu ya usalama mara moja.",
    activeTripTitle: "Safari Inayoendelea na Gharama",
    noActiveTrip: "Hakuna safari inayoendelea kwa gari hili.",
    tripRoute: "Njia",
    driver: "Dereva",
    fuelCost: "Gharama ya mafuta",
    finesCost: "Faini za barabarani",
    receiptsCost: "Stakabadhi na nyinginezo",
    totalTripCost: "Jumla ya Gharama Zilizotumika",
    uploadFine: "Weka Faini ya Trafiki",
    uploadReceipt: "Weka Risiti/Stakabadhi",
    addCostFine: "Weka Gharama / Faini",
    viewExpenses: "Tazama Gharama Zote",
    activeDriverLabel: "Kazini",
    whoIsDriving: "Je, unaendesha chombo hiki?",
    driverCheckInPrompt: "Gusa ili kusaini kama dereva",
    driverSignInBtn: "Saini Dereva",
    changeDriver: "Badilisha",
    openDriverPortal: "Tovuti ya Dereva",
    chooseOption: "Chagua unachotaka kufanya",
    askForMoney: "Omba Pesa",
    askForMoneySub: "Omba posho ya safari, dharura au gharama ya barabarani",
    askForMoneyBadge: "Fedha / Simu",
    myMoneyRequests: "Maombi Yako ya Pesa",
  },
};

export default function MobileMachine() {
  const { id } = useParams<{ id: string }>();
  const { user, profile, organisation, loading: authLoading } = useAuth();
  const { lang } = useI18n();
  const t = T[lang];

  const [machine, setMachine] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [logOpen, setLogOpen] = useState(false);
  const [readingOpen, setReadingOpen] = useState(false);
  const [fuelOpen, setFuelOpen] = useState(false);
  const [inspectOpen, setInspectOpen] = useState(false);
  const [tripOpen, setTripOpen] = useState(false);

  // Active trip & driver expenses/fines tracking
  const [activeTrip, setActiveTrip] = useState<any>(null);
  const [loadingTrip, setLoadingTrip] = useState(false);
  const [expenseDialogOpen, setExpenseDialogOpen] = useState(false);
  const [expensesListOpen, setExpensesListOpen] = useState(false);
  const [expenseDialogType, setExpenseDialogType] = useState<"fine" | "receipt" | "toll" | "parking" | "fuel" | "repair" | "other">("receipt");

  // Active driver fast check-in (localStorage-persisted)
  const [activeDriver, setActiveDriver] = useState<ActiveDriverSession | null>(() => getActiveDriverSession());
  const [driverModalOpen, setDriverModalOpen] = useState(false);

  // Driver QR "Ask for Money" dialog & live local status tracker
  const [moneyRequestOpen, setMoneyRequestOpen] = useState(false);
  const [myMoneyRequests, setMyMoneyRequests] = useState<DriverMoneyRequestReceiptStub[]>([]);
  const [refreshingMoneyStatus, setRefreshingMoneyStatus] = useState(false);

  // QR encoded driver from scan URL (?d=...&di=...)
  const [qrDriver, setQrDriver] = useState<{ id?: string | null; name: string } | null>(() => {
    if (typeof window === "undefined") return null;
    const searchParams = new URLSearchParams(window.location.search);
    const dName = searchParams.get("d") || searchParams.get("driverName");
    const dId = searchParams.get("di") || searchParams.get("driverId");
    return dName ? { id: dId || null, name: dName } : null;
  });

  // Dynamic pre-trip inspection link preserving vehicle & driver metadata
  const inspectUrl = useMemo(() => {
    if (!id) return "/";
    const params = new URLSearchParams();
    const dId = activeDriver?.id || qrDriver?.id;
    const dName = activeDriver?.full_name || qrDriver?.name;
    if (dId) params.set("driverId", dId);
    if (dName) params.set("driverName", dName);
    if (machine?.name) params.set("n", machine.name);
    if (machine?.plate_number) params.set("p", machine.plate_number);
    if (machine?.organisation_id) params.set("o", machine.organisation_id);
    const qStr = params.toString();
    return `/m/${id}/inspect${qStr ? `?${qStr}` : ""}`;
  }, [id, machine, activeDriver, qrDriver]);

  // Asset category check: fleet asset (Vehicle, Trailer, Truck, or with plate number) vs factory plant machine
  const isFleetAsset = useMemo(() => {
    if (!machine) return false;
    const cat = (machine.category || "").toLowerCase();
    return (
      cat === "vehicle" ||
      cat === "trailer" ||
      cat === "truck" ||
      cat.includes("truck") ||
      cat.includes("vehicle") ||
      cat.includes("trailer") ||
      Boolean(machine.plate_number) ||
      Boolean((machine as any).is_trailer) ||
      machine.industry_profile === "fleet_logistics" ||
      organisation?.industry_profile === "fleet_logistics"
    );
  }, [machine, organisation]);

  // Company branding & photo upload states
  const [companyInfo, setCompanyInfo] = useState<{ name: string; logo_url: string | null }>({
    name: "",
    logo_url: null,
  });
  const [uploadingCover, setUploadingCover] = useState(false);
  const [authPromptOpen, setAuthPromptOpen] = useState(false);
  const [authPromptAction, setAuthPromptAction] = useState<"trip" | "fuel" | "expense">("trip");

  // fault report form (visible when not signed in, different org, or when a signed-in own-org user clicks "Report fault")
  const [reporterName, setReporterName] = useState("");
  const [reporterPhone, setReporterPhone] = useState("");
  const [faultDesc, setFaultDesc] = useState("");
  const [faultSeverity, setFaultSeverity] = useState("major");
  const [faultPhoto, setFaultPhoto] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submittedOffline, setSubmittedOffline] = useState(false);
  const [showFaultForm, setShowFaultForm] = useState(false);

  // accident/incident report form (same visibility rule as the fault report form)
  const [incidentType, setIncidentType] = useState("accident");
  const [incidentSeverity, setIncidentSeverity] = useState("major");
  const [incidentDesc, setIncidentDesc] = useState("");
  const [incidentLocation, setIncidentLocation] = useState("");
  const [personsInvolved, setPersonsInvolved] = useState("");
  const [incidentPhoto, setIncidentPhoto] = useState<File | null>(null);
  const [submittingIncident, setSubmittingIncident] = useState(false);
  const [incidentSubmitted, setIncidentSubmitted] = useState(false);
  const [incidentSubmittedOffline, setIncidentSubmittedOffline] = useState(false);
  const [showAccidentForm, setShowAccidentForm] = useState(false);

  // signed-in extras
  const [myWOs, setMyWOs] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [kb, setKb] = useState<any[]>([]);

  const isOwnOrg = !!profile && machine && profile.organisation_id === machine.organisation_id;

  const loadActiveTrip = async () => {
    if (!id) return;
    setLoadingTrip(true);
    try {
      // 1. Try public RPC
      const { data, error } = await (supabase as any).rpc("get_active_trip_for_machine_public", {
        _machine_id: id,
      });
      if (!error && data && data.length > 0) {
        setActiveTrip(data[0]);
        setLoadingTrip(false);
        return;
      }

      // 2. Fallback direct query if authenticated
      const { data: tripData } = await (supabase as any)
        .from("trips")
        .select(`
          id,
          organisation_id,
          machine_id,
          driver_id,
          purpose,
          origin,
          destination,
          start_odo,
          start_at,
          fuel_used_l,
          cost,
          status,
          cargo_description,
          driver:drivers(full_name, photo_url)
        `)
        .eq("machine_id", id)
        .eq("status", "in_progress")
        .order("start_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (tripData) {
        // Query expenses
        const { data: expData } = await (supabase as any)
          .from("trip_expenses")
          .select("amount, expense_type")
          .eq("trip_id", tripData.id);

        let expList = expData || [];
        let parsedCargo: any = null;
        if (tripData.cargo_description) {
          const parsed = parseCargoMeta(tripData.cargo_description);
          if (parsed && Array.isArray(parsed.expenses)) {
            expList = parsed.expenses;
          }
          parsedCargo = parsed;
        }
        const totalExpenses = expList.reduce((sum: number, e: any) => sum + (Number(e.amount) || 0), 0);
        const totalFines = expList.filter((e: any) => e.expense_type === "fine").reduce((sum: number, e: any) => sum + (Number(e.amount) || 0), 0);
        const totalReceipts = expList.filter((e: any) => e.expense_type !== "fine").reduce((sum: number, e: any) => sum + (Number(e.amount) || 0), 0);

        const rawClient = parsedCargo?.client || (tripData.purpose?.startsWith("Client:") ? tripData.purpose.replace(/^Client:\s*/i, "") : null);
        const cleanClient = rawClient ? rawClient.replace(/^[,\s]+|[,\s]+$/g, "").trim() : null;
        const cleanCargo = parsedCargo?.cargo || null;
        const cleanPurpose = tripData.purpose
          ? tripData.purpose.replace(/^[,\s]+|[,\s]+$/g, "").trim()
          : null;

        setActiveTrip({
          trip_id: tripData.id,
          organisation_id: tripData.organisation_id,
          machine_id: tripData.machine_id,
          driver_id: tripData.driver_id,
          driver_name: tripData.driver?.full_name ?? null,
          driver_photo: tripData.driver?.photo_url ?? null,
          client_name: cleanClient,
          clean_cargo: cleanCargo,
          purpose: cleanPurpose,
          origin: tripData.origin ? tripData.origin.replace(/^[,\s]+|[,\s]+$/g, "").trim() : null,
          destination: tripData.destination ? tripData.destination.replace(/^[,\s]+|[,\s]+$/g, "").trim() : null,
          start_odo: tripData.start_odo,
          start_at: tripData.start_at,
          fuel_used_l: tripData.fuel_used_l,
          fuel_cost: tripData.cost,
          status: tripData.status,
          total_expenses_cost: totalExpenses,
          total_fines_cost: totalFines,
          total_receipts_cost: totalReceipts,
          expenses_count: expList.length,
        });
      } else {
        setActiveTrip(null);
      }
    } catch (err) {
      console.error("Failed to load active trip", err);
    } finally {
      setLoadingTrip(false);
    }
  };

  const refreshMachineAndHistory = () => {
    if (!machine) return;
    (supabase as any).rpc("get_machine_public", { _machine_id: machine.id }).then(({ data }: any) => {
      if (data?.[0]) setMachine(data[0]);
    });
    loadActiveTrip();
    supabase
      .from("service_logs")
      .select("id, title, performed_at, service_type")
      .eq("machine_id", machine.id)
      .order("performed_at", { ascending: false })
      .limit(5)
      .then(({ data }) => setHistory(data ?? []));
  };

  const loadCompanyBranding = async (orgId?: string | null, fallbackName?: string | null, fallbackLogo?: string | null) => {
    if (fallbackName || fallbackLogo) {
      setCompanyInfo((prev) => ({
        name: fallbackName || prev.name,
        logo_url: fallbackLogo || prev.logo_url,
      }));
    }

    if (!orgId) return;

    try {
      const { data, error } = await (supabase as any).rpc("get_safety_gateway_org_public", {
        p_org_id: orgId,
      });
      if (!error && data && data.length > 0) {
        setCompanyInfo({
          name: data[0].name || fallbackName || "Company",
          logo_url: data[0].logo_url || fallbackLogo || null,
        });
        return;
      }

      // Fallback direct query if authenticated
      const { data: directOrg } = await supabase
        .from("organisations")
        .select("name, logo_url")
        .eq("id", orgId)
        .maybeSingle();

      if (directOrg) {
        setCompanyInfo({
          name: directOrg.name || fallbackName || "Company",
          logo_url: directOrg.logo_url || fallbackLogo || null,
        });
      }
    } catch (e) {
      console.warn("Failed to load company branding:", e);
    }
  };

  const handleUploadCover = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !machine) return;
    setUploadingCover(true);
    try {
      const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
      const path = `${machine.organisation_id || "public"}/covers/${machine.id}/${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from("machine-docs")
        .upload(path, file, { upsert: true });
      if (upErr) throw upErr;
      const { data: pubData } = supabase.storage
        .from("machine-docs")
        .getPublicUrl(path);
      const coverUrl = pubData?.publicUrl || path;
      const { error: updateErr } = await supabase
        .from("machines")
        .update({ cover_image_url: coverUrl })
        .eq("id", machine.id);
      if (updateErr) throw updateErr;
      setMachine((m: any) => ({ ...m, cover_image_url: coverUrl }));
      toast.success("Vehicle photo updated successfully");
    } catch (err: any) {
      toast.error(err.message || "Failed to upload photo");
    } finally {
      setUploadingCover(false);
    }
  };

  const handleStartTripClick = () => {
    if (activeTrip) {
      setExpensesListOpen(true);
    } else if (user && isOwnOrg) {
      setTripOpen(true);
    } else {
      setAuthPromptAction("trip");
      setAuthPromptOpen(true);
    }
  };

  const handleLogFuelClick = () => {
    if (user && isOwnOrg) {
      setFuelOpen(true);
    } else {
      setAuthPromptAction("fuel");
      setAuthPromptOpen(true);
    }
  };

  const handleAddCostFineClick = () => {
    setExpenseDialogType("fine");
    if (activeTrip || (user && isOwnOrg)) {
      setExpenseDialogOpen(true);
    } else {
      setAuthPromptAction("expense");
      setAuthPromptOpen(true);
    }
  };

  useEffect(() => {
    if (user && isOwnOrg && profile) {
      setReporterName(profile.full_name ?? "");
      setReporterPhone(profile.phone ?? "");
    } else if (activeDriver) {
      if (activeDriver.full_name) setReporterName(activeDriver.full_name);
      if (activeDriver.phone) setReporterPhone(activeDriver.phone);
    } else if (qrDriver) {
      if (!reporterName && qrDriver.name) setReporterName(qrDriver.name);
    }
  }, [user, isOwnOrg, profile, activeDriver, qrDriver]);

  const [roadworthiness, setRoadworthiness] = useState<{
    state: "fit" | "due" | "grounded";
    label: string;
    description: string;
  }>({
    state: "due",
    label: "INSPECTION DUE",
    description: "Daily pre-trip inspection required before driving.",
  });

  const loadRoadworthiness = async (m: any) => {
    if (!id || !m) return;
    if (m.status === "maintenance" || m.status === "retired") {
      setRoadworthiness({
        state: "grounded",
        label: "GROUNDED / DO NOT DRIVE",
        description: "Vehicle is currently flagged for maintenance or out of service.",
      });
      return;
    }

    try {
      const [{ data: openFaults }, { data: recentInsp }] = await Promise.all([
        (supabase as any)
          .from("fault_reports")
          .select("id, severity")
          .eq("machine_id", id)
          .eq("severity", "critical")
          .limit(1),
        (supabase as any)
          .from("checklist_executions")
          .select("performed_at, overall_result")
          .eq("machine_id", id)
          .order("performed_at", { ascending: false })
          .limit(1),
      ]);

      if (openFaults && openFaults.length > 0) {
        setRoadworthiness({
          state: "grounded",
          label: "GROUNDED / DO NOT DRIVE",
          description: "Active critical safety breakdown reported on this vehicle.",
        });
        return;
      }

      if (recentInsp && recentInsp.length > 0) {
        const last = recentInsp[0];
        const hoursAgo = (Date.now() - new Date(last.performed_at).getTime()) / (1000 * 60 * 60);
        if (hoursAgo <= 24 && last.overall_result === "ok") {
          setRoadworthiness({
            state: "fit",
            label: "FIT FOR ROAD / PASSED",
            description: `Passed pre-trip walkaround ${hoursAgo < 1 ? "just now" : `${Math.round(hoursAgo)}h ago`}. Safe to operate.`,
          });
          return;
        }
      }

      setRoadworthiness({
        state: "due",
        label: "INSPECTION DUE",
        description: "Daily pre-trip inspection required before starting journey.",
      });
    } catch {
      // Fallback offline due state
    }
  };

  useEffect(() => {
    if (!id) return;

    // 1. Instant offline hydration from QR search parameters or local device cache
    const searchParams = new URLSearchParams(window.location.search);
    const paramName = searchParams.get("n");
    const paramOrg = searchParams.get("o");
    const paramLogo = searchParams.get("ol");
    const paramDriver = searchParams.get("d") || searchParams.get("driverName");
    const paramDriverId = searchParams.get("di") || searchParams.get("driverId");

    if (paramDriver) {
      setQrDriver({ id: paramDriverId || null, name: paramDriver });
    }

    const cachedStr = localStorage.getItem(`mc_machine_cache_${id}`);
    let initialMachine: any = null;

    if (paramOrg || paramLogo) {
      setCompanyInfo({
        name: paramOrg || organisation?.name || user?.user_metadata?.company_name || "",
        logo_url: paramLogo || organisation?.logo_url || null,
      });
    }

    if (cachedStr) {
      try {
        initialMachine = JSON.parse(cachedStr);
      } catch {
        // ignore corrupt cache
      }
    } else if (paramName) {
      initialMachine = {
        id,
        name: paramName,
        plate_number: searchParams.get("p") || null,
        registration_number: searchParams.get("r") || null,
        current_hours: searchParams.get("h") ? Number(searchParams.get("h")) : null,
        category: searchParams.get("c") || "Vehicle",
        organisation_name: paramOrg || "Fleet Depot",
        status: "active",
      };
    }

    if (initialMachine) {
      setMachine(initialMachine);
      setLoading(false);
      loadRoadworthiness(initialMachine);
      loadCompanyBranding(initialMachine.organisation_id, initialMachine.organisation_name || paramOrg, paramLogo);
    } else {
      setLoading(true);
    }

    // 2. Fetch fresh record from Supabase
    Promise.resolve((supabase as any).rpc("get_machine_public", { _machine_id: id }))
      .then(({ data, error }: any) => {
        if (!error && data && data.length > 0) {
          const row = data[0];
          setMachine(row);
          loadRoadworthiness(row);
          loadCompanyBranding(
            row.organisation_id,
            row.organisation_name || paramOrg,
            row.org_logo_url || paramLogo,
          );
          try {
            localStorage.setItem(`mc_machine_cache_${id}`, JSON.stringify(row));
          } catch {
            // ignore storage quota errors
          }
        } else if (!initialMachine) {
          setMachine(null);
        }
        setLoading(false);
      })
      .catch(() => {
        if (!initialMachine) setMachine(null);
        setLoading(false);
      });

    // 3. Hydrate and refresh driver's own money requests submitted on this device for this vehicle
    const localStubs = getSavedQrMoneyStubs(id);
    setMyMoneyRequests(localStubs);
    if (localStubs.length > 0) {
      refreshQrMoneyStubsStatus(id).then(setMyMoneyRequests).catch(() => {});
    }

    loadActiveTrip();
  }, [id]);

  useEffect(() => {
    if (!user || !machine || !isOwnOrg) return;
    // Load my open WOs on this machine + recent history + KB
    supabase
      .from("work_orders")
      .select("id, wo_number, title, status, priority, due_date")
      .eq("machine_id", machine.id)
      .eq("assignee_id", user.id)
      .in("status", ["open", "in_progress"])
      .order("created_at", { ascending: false })
      .limit(5)
      .then(({ data }) => setMyWOs(data ?? []));

    supabase
      .from("service_logs")
      .select("id, title, performed_at, service_type")
      .eq("machine_id", machine.id)
      .order("performed_at", { ascending: false })
      .limit(5)
      .then(({ data }) => setHistory(data ?? []));

    supabase
      .from("knowledge_items")
      .select("id, title, category")
      .eq("machine_id", machine.id)
      .limit(5)
      .then(({ data }) => setKb(data ?? []));
  }, [user, machine, isOwnOrg]);

  const submitFault = async () => {
    if (!machine) return;
    if (!reporterName.trim() || !reporterPhone.trim() || !faultDesc.trim()) {
      toast.error(t.requireFields);
      return;
    }
    if (faultPhoto && faultPhoto.size > 5 * 1024 * 1024) {
      toast.error("Photo too large. Please keep it under 5 MB.");
      return;
    }

    setSubmitting(true);
    const reportFields = {
      organisation_id: machine.organisation_id,
      machine_id: machine.id,
      reporter_name: reporterName.trim(),
      reporter_phone: reporterPhone.trim(),
      description: faultDesc.trim(),
      severity: faultSeverity,
      created_by: user?.id ?? null,
    };

    const resetForm = () => {
      setFaultDesc("");
      setFaultPhoto(null);
      setFaultSeverity("major");
      if (!user || !isOwnOrg) { setReporterName(""); setReporterPhone(""); }
    };

    try {
      let photo_url: string | null = null;
      if (faultPhoto) {
        const ext = (faultPhoto.name.split(".").pop() || "jpg").toLowerCase();
        const path = `${machine.organisation_id}/faults/${machine.id}/${crypto.randomUUID()}.${ext}`;
        const { error: upErr } = await supabase.storage
          .from("machine-docs")
          .upload(path, faultPhoto, { contentType: faultPhoto.type, upsert: false });
        if (upErr) throw upErr;
        photo_url = path;
      }

      const { error } = await (supabase as any).from("fault_reports").insert({ ...reportFields, photo_url });
      if (error) throw error;

      setSubmitted(true);
      setSubmittedOffline(false);
      resetForm();
      toast.success(t.submitted);
    } catch (e: any) {
      if (looksOffline(e)) {
        await enqueue("fault_report", { ...reportFields, photo: faultPhoto });
        setSubmitted(true);
        setSubmittedOffline(true);
        resetForm();
      } else {
        toast.error(e.message ?? "Failed to submit report");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const submitAccident = async () => {
    if (!machine) return;
    if (!reporterName.trim() || !reporterPhone.trim() || !incidentDesc.trim()) {
      toast.error(t.requireFields);
      return;
    }
    if (incidentPhoto && incidentPhoto.size > 5 * 1024 * 1024) {
      toast.error("Photo too large. Please keep it under 5 MB.");
      return;
    }

    setSubmittingIncident(true);
    const incidentId = crypto.randomUUID();
    const incidentFields = {
      id: incidentId,
      organisation_id: machine.organisation_id,
      machine_id: machine.id,
      incident_type: incidentType,
      severity: incidentSeverity,
      occurred_at: new Date().toISOString(),
      location: incidentLocation.trim() || null,
      persons_involved: personsInvolved.trim() || null,
      description: incidentDesc.trim(),
      reporter_name: reporterName.trim(),
      reporter_phone: reporterPhone.trim(),
      reported_by: user?.id ?? null,
    };

    const resetForm = () => {
      setIncidentDesc("");
      setIncidentLocation("");
      setPersonsInvolved("");
      setIncidentPhoto(null);
      setIncidentType("accident");
      setIncidentSeverity("major");
      if (!user || !isOwnOrg) { setReporterName(""); setReporterPhone(""); }
    };

    try {
      let photo_url: string | null = null;
      if (incidentPhoto) {
        const ext = (incidentPhoto.name.split(".").pop() || "jpg").toLowerCase();
        const path = `${machine.organisation_id}/incidents/${machine.id}/${crypto.randomUUID()}.${ext}`;
        const { error: upErr } = await supabase.storage
          .from("machine-docs")
          .upload(path, incidentPhoto, { contentType: incidentPhoto.type, upsert: false });
        if (upErr) throw upErr;
        photo_url = path;
      }

      const { error } = await (supabase as any).from("safety_incidents").insert({ ...incidentFields, photo_url });
      if (error) throw error;

      supabase.functions.invoke("notify-accident-sms", { body: { incidentId } }).catch(() => {});

      setIncidentSubmitted(true);
      setIncidentSubmittedOffline(false);
      resetForm();
      toast.success(t.accidentSubmitted);
    } catch (e: any) {
      if (looksOffline(e)) {
        await enqueue("safety_incident", { ...incidentFields, photo: incidentPhoto });
        setIncidentSubmitted(true);
        setIncidentSubmittedOffline(true);
        resetForm();
      } else {
        toast.error(e.message ?? "Failed to submit report");
      }
    } finally {
      setSubmittingIncident(false);
    }
  };

  if (loading || authLoading) return <PageLoader />;

  if (!machine) return (
    <div className="min-h-screen bg-background p-6">
      <div className="mx-auto max-w-md text-center">
        <p className="text-muted-foreground">{t.notFound}</p>
        <Link to="/" className="mt-4 inline-block text-primary hover:underline">Home</Link>
      </div>
    </div>
  );

  const statusClass = STATUS_COLORS[machine.status] ?? "bg-muted text-muted-foreground";

  return (
    <div className="min-h-screen bg-background p-4 sm:p-6">
      <div className="mx-auto max-w-md space-y-5">
        {/* Header with Company Logo & Name */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-10 w-10 shrink-0">
              <CompanyBrandLogo
                logoUrl={companyInfo.logo_url || organisation?.logo_url}
                companyName={companyInfo.name || organisation?.name || user?.user_metadata?.company_name}
                className="h-10 w-10 rounded-xl shadow-sm"
              />
            </div>
            <div className="min-w-0">
              <span className="font-bold text-sm tracking-tight text-foreground truncate block">
                {companyInfo.name || organisation?.name || user?.user_metadata?.company_name || "Company"}
              </span>
              <span className="text-[10px] text-muted-foreground uppercase font-semibold tracking-wider block">
                {isFleetAsset ? "Fleet Management" : "Equipment Hub"}
              </span>
            </div>
          </div>
          <LanguageSwitcher />
        </div>

        {/* Roadworthiness Status Banner (for Vehicles & Trailers) */}
        {isFleetAsset && (
          <div
            className={`rounded-2xl border p-4 flex items-center gap-3.5 shadow-sm transition-all ${
              roadworthiness.state === "fit"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-950 dark:text-emerald-100"
                : roadworthiness.state === "grounded"
                ? "border-rose-500/40 bg-rose-500/15 text-rose-950 dark:text-rose-100"
                : "border-amber-500/30 bg-amber-500/10 text-amber-950 dark:text-amber-100"
            }`}
          >
            <div
              className={`p-2.5 rounded-xl shrink-0 ${
                roadworthiness.state === "fit"
                  ? "bg-emerald-500/20 text-emerald-600 dark:text-emerald-400"
                  : roadworthiness.state === "grounded"
                  ? "bg-rose-500/20 text-rose-600 dark:text-rose-400"
                  : "bg-amber-500/20 text-amber-600 dark:text-amber-400"
              }`}
            >
              {roadworthiness.state === "fit" ? (
                <ShieldCheck className="h-6 w-6" />
              ) : roadworthiness.state === "grounded" ? (
                <AlertOctagon className="h-6 w-6" />
              ) : (
                <AlertTriangle className="h-6 w-6" />
              )}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-bold text-xs tracking-wider uppercase">
                  {roadworthiness.label}
                </span>
              </div>
              <p className="text-xs opacity-90 mt-0.5 leading-snug">
                {roadworthiness.description}
              </p>
            </div>
          </div>
        )}

        {/* Identity card with Enhanced Vehicle Photo */}
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          {machine.cover_image_url ? (
            <div className="relative h-64 sm:h-72 w-full overflow-hidden bg-slate-950 flex items-center justify-center group">
              {/* Ambient blurred backdrop of the vehicle image to fill background naturally */}
              <div className="absolute inset-0 filter blur-xl scale-125 opacity-35 pointer-events-none">
                <CoverImage
                  value={machine.cover_image_url}
                  alt=""
                  className="w-full h-full object-cover"
                />
              </div>

              {/* Sharp foreground vehicle image - centered and never cropped awkwardly */}
              <CoverImage
                value={machine.cover_image_url}
                alt={machine.name}
                className="relative z-10 max-h-full max-w-full object-contain mx-auto transition-transform duration-500 group-hover:scale-105 drop-shadow-2xl p-2"
              />

              {/* Bottom vignette gradient for contrast */}
              <div className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/90 via-black/40 to-transparent pointer-events-none z-20" />

              {/* Overlaid Badges */}
              <div className="absolute top-3 left-3 z-30 flex items-center gap-1.5 rounded-full bg-black/60 backdrop-blur-md px-3 py-1 text-xs font-semibold text-white shadow-md border border-white/10">
                <Car className="h-3.5 w-3.5 text-primary" /> {machine.category || "Vehicle"}
              </div>

              <span className={`absolute top-3 right-3 z-30 rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-wider shadow-md backdrop-blur-md ${statusClass}`}>
                {machine.status}
              </span>

              {machine.plate_number && (
                <div className="absolute bottom-3 left-3 z-30 flex items-center gap-2">
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-amber-400 text-black font-mono font-black text-xs tracking-wider border-2 border-amber-500 shadow-xl">
                    <span className="text-[9px] uppercase font-sans font-black bg-black/10 px-1 rounded">TZ</span>
                    {machine.plate_number}
                  </div>
                </div>
              )}

              {user && isOwnOrg && (
                <label className="absolute bottom-3 right-3 z-30 cursor-pointer text-[11px] text-white/90 hover:text-white bg-black/60 hover:bg-black/80 backdrop-blur-md px-2.5 py-1 rounded-lg border border-white/20 flex items-center gap-1 shadow-md transition-colors">
                  <Camera className="h-3 w-3" />
                  <span>{uploadingCover ? "Updating…" : "Change photo"}</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    disabled={uploadingCover}
                    onChange={handleUploadCover}
                  />
                </label>
              )}
            </div>
          ) : (
            <div className="relative h-60 sm:h-64 w-full overflow-hidden bg-gradient-to-br from-slate-950 via-slate-900 to-primary/20 rounded-t-2xl flex flex-col justify-between p-4">
              <div className="absolute inset-0 opacity-15 bg-[radial-gradient(#ffffff_1px,transparent_1px)] [background-size:16px_16px]" />
              
              <div className="relative z-10 flex items-center justify-between w-full">
                <div className="flex items-center gap-1.5 rounded-full bg-white/10 backdrop-blur-md px-3 py-1 text-xs font-semibold text-white border border-white/10">
                  <Car className="h-3.5 w-3.5 text-primary" /> {machine.category || "Vehicle"}
                </div>
                <span className={`rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-wider shadow-md ${statusClass}`}>
                  {machine.status}
                </span>
              </div>

              <div className="relative z-10 flex flex-col items-center justify-center my-auto py-2 text-center">
                <div className="p-3.5 rounded-2xl bg-white/10 border border-white/15 shadow-2xl mb-2 backdrop-blur-sm">
                  {isFleetAsset ? (
                    <Truck className="h-12 w-12 text-amber-300" />
                  ) : (
                    <Car className="h-12 w-12 text-white/90" />
                  )}
                </div>
                <p className="text-white font-bold text-base tracking-tight px-2 truncate max-w-full">
                  {machine.name}
                </p>
                <p className="text-white/75 text-xs font-medium tracking-wide mt-0.5">
                  {[machine.make, machine.model, machine.year].filter(Boolean).join(" · ") || "Fleet Vehicle"}
                </p>
                {user && isOwnOrg && (
                  <label className="mt-2.5 cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-primary text-primary-foreground text-xs font-semibold shadow-lg hover:bg-primary/90 transition-transform active:scale-95">
                    <Camera className="h-3.5 w-3.5" />
                    <span>{uploadingCover ? "Uploading…" : "Add Vehicle Photo"}</span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      disabled={uploadingCover}
                      onChange={handleUploadCover}
                    />
                  </label>
                )}
              </div>

              <div className="relative z-10 flex items-center justify-between w-full">
                {machine.plate_number ? (
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-amber-400 text-black font-mono font-black text-xs tracking-wider border border-amber-500 shadow-md">
                    <span className="text-[9px] uppercase font-sans font-black bg-black/10 px-1 rounded">TZ</span>
                    {machine.plate_number}
                  </div>
                ) : <div />}
              </div>
            </div>
          )}
          <div className="p-5 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <h1 className="text-xl font-bold leading-tight">{machine.name}</h1>
              {!machine.cover_image_url && (
                <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${statusClass}`}>
                  {machine.status}
                </span>
              )}
            </div>
            <p className="text-sm text-muted-foreground">
              {[machine.make, machine.model, machine.year].filter(Boolean).join(" · ") || machine.category}
            </p>
            <p className="text-xs text-muted-foreground">{t.org}: {companyInfo.name || machine.organisation_name || "Company"}</p>
            <div className="grid grid-cols-2 gap-1 pt-1 text-xs">
              {machine.registration_number && (
                <p><span className="text-muted-foreground">{t.reg}:</span> {machine.registration_number}</p>
              )}
              {machine.serial_number && (
                <p><span className="text-muted-foreground">{t.sn}:</span> {machine.serial_number}</p>
              )}
              {machine.plate_number && !machine.cover_image_url && (
                <p><span className="text-muted-foreground">Plate:</span> {machine.plate_number}</p>
              )}
              {(machine.current_odometer_km != null || machine.current_hours != null) && (
                <p className="col-span-2">
                  <span className="text-muted-foreground">{isFleetAsset ? "Odometer" : t.hours}:</span>{" "}
                  {Number(machine.current_odometer_km ?? machine.current_hours).toLocaleString()} {isFleetAsset ? "km" : "hrs"}
                </p>
              )}
              {machine.home_depot && (
                <p><span className="text-muted-foreground">Depot:</span> {machine.home_depot}</p>
              )}
              {machine.fuel_type && (
                <p><span className="text-muted-foreground">Fuel:</span> <span className="capitalize">{machine.fuel_type}</span></p>
              )}
              {machine.last_service_date && (
                <p className="col-span-2"><span className="text-muted-foreground">Last service:</span> {format(new Date(machine.last_service_date), "d MMM yyyy")}</p>
              )}
            </div>
          </div>
        </div>

        {/* Dedicated Driver Mode 4-Tile Hub (for vehicles & trailers) */}
        {isFleetAsset ? (
          <div className="space-y-3">
            {/* Fast Driver Check-in Banner */}
            <div className="rounded-2xl border border-border bg-card p-3 shadow-sm flex items-center justify-between gap-3">
              {activeDriver ? (
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="relative h-10 w-10 rounded-full overflow-hidden border border-emerald-500/40 bg-muted shadow-2xs shrink-0 ring-1 ring-emerald-500/20">
                    <CoverImage
                      value={activeDriver.photo_url}
                      alt={activeDriver.full_name}
                      className="h-full w-full object-cover object-center"
                      fallback={
                        <div className="h-full w-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold text-xs flex items-center justify-center">
                          {activeDriver.full_name.slice(0, 2).toUpperCase()}
                        </div>
                      }
                    />
                    <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-emerald-500 border border-background" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-foreground truncate">{activeDriver.full_name}</span>
                      <Badge variant="outline" className="text-[9px] px-1 py-0 border-emerald-500/40 text-emerald-600 shrink-0">
                        {t.activeDriverLabel}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-muted-foreground truncate">
                      {activeDriver.driver_code ? `Code: ${activeDriver.driver_code}` : activeDriver.phone || "Active Driver"}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="h-9 w-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                    <User className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-semibold text-foreground block truncate">
                      {qrDriver ? `Assigned: ${qrDriver.name}` : t.whoIsDriving}
                    </span>
                    <span className="text-[11px] text-muted-foreground block truncate">
                      {qrDriver ? "Tap check-in to confirm duty" : t.driverCheckInPrompt}
                    </span>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-1.5 shrink-0">
                {activeDriver ? (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setDriverModalOpen(true)}
                      className="text-xs h-8 px-2.5 text-muted-foreground hover:text-foreground"
                    >
                      {t.changeDriver}
                    </Button>
                    <Link
                      to="/driver"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline px-2.5 py-1 bg-primary/10 rounded-lg h-8"
                    >
                      {t.openDriverPortal}
                      <ArrowRight className="h-3 w-3" />
                    </Link>
                  </>
                ) : (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setDriverModalOpen(true)}
                      className="text-xs h-8 px-3 font-semibold gap-1.5 shadow-sm"
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      {t.driverSignInBtn}
                    </Button>
                    <Link
                      to="/driver"
                      className="inline-flex items-center justify-center text-muted-foreground hover:text-foreground h-8 w-8 rounded-lg border border-border"
                      title={t.openDriverPortal}
                    >
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                  </>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Route className="h-3.5 w-3.5 text-primary" /> {t.chooseOption}
              </span>
              <span className="text-[10px] text-muted-foreground uppercase font-semibold">QR Driver Hub</span>
            </div>

            {/* Featured Primary Option: Ask for Money via QR */}
            <button
              type="button"
              onClick={() => setMoneyRequestOpen(true)}
              className="w-full flex items-center justify-between gap-3 p-4 rounded-2xl border-2 border-emerald-500/40 bg-gradient-to-r from-emerald-500/15 via-emerald-500/10 to-teal-500/10 hover:from-emerald-500/20 hover:to-teal-500/15 transition-all text-left shadow-sm active:scale-[0.99]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="p-2.5 rounded-xl bg-emerald-600 text-white shadow-sm shrink-0">
                  <Banknote className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-foreground">{t.askForMoney}</span>
                    <Badge className="bg-emerald-600 hover:bg-emerald-600 text-white text-[10px] px-1.5 py-0">
                      {t.askForMoneyBadge}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug">
                    {t.askForMoneySub}
                  </p>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
            </button>

            <div className="grid grid-cols-2 gap-2.5">
              {/* Tile 1: Pre-Trip Inspection */}
              <Link
                to={inspectUrl}
                className={`flex flex-col justify-between p-3.5 rounded-2xl border transition-all text-left group ${
                  roadworthiness.state === "fit"
                    ? "border-emerald-500/30 bg-emerald-500/5 hover:bg-emerald-500/10"
                    : "border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/15"
                }`}
              >
                <div className="flex items-start justify-between w-full">
                  <div className={`p-2 rounded-xl ${roadworthiness.state === "fit" ? "bg-emerald-500/15 text-emerald-600" : "bg-amber-500/20 text-amber-600"}`}>
                    <ClipboardCheck className="h-5 w-5" />
                  </div>
                  <Badge variant="outline" className={`text-[10px] font-semibold ${roadworthiness.state === "fit" ? "border-emerald-500/30 text-emerald-600" : "border-amber-500/40 text-amber-600"}`}>
                    {roadworthiness.state === "fit" ? "Passed" : "Due"}
                  </Badge>
                </div>
                <div className="mt-2.5">
                  <div className="font-bold text-sm text-foreground">Pre-Trip Check</div>
                  <p className="text-[11px] text-muted-foreground mt-0.5">Walkaround checklist</p>
                </div>
              </Link>

              {/* Tile 2: Trip Dispatch */}
              <button
                type="button"
                onClick={handleStartTripClick}
                className="flex flex-col justify-between p-3.5 rounded-2xl border border-border bg-card hover:bg-muted/50 transition-all text-left group"
              >
                <div className="flex items-start justify-between w-full">
                  <div className="p-2 rounded-xl bg-primary/10 text-primary">
                    <Route className="h-5 w-5" />
                  </div>
                  <Badge variant="outline" className="text-[10px] font-semibold text-primary border-primary/30">
                    {activeTrip ? "In Route" : "Dispatch"}
                  </Badge>
                </div>
                <div className="mt-2.5">
                  <div className="font-bold text-sm text-foreground">{activeTrip ? "Trip Active" : "Start Trip"}</div>
                  <p className="text-[11px] text-muted-foreground mt-0.5 truncate">
                    {activeTrip ? `${activeTrip.origin || "Origin"} → ${activeTrip.destination || "Dest"}` : "Log departure odo"}
                  </p>
                </div>
              </button>

              {/* Tile 3: Fuel & Litres */}
              <button
                type="button"
                onClick={handleLogFuelClick}
                className="flex flex-col justify-between p-3.5 rounded-2xl border border-border bg-card hover:bg-muted/50 transition-all text-left group"
              >
                <div className="flex items-start justify-between w-full">
                  <div className="p-2 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400">
                    <Fuel className="h-5 w-5" />
                  </div>
                  <DollarSign className="h-4 w-4 text-muted-foreground" />
                </div>
                <div className="mt-2.5">
                  <div className="font-bold text-sm text-foreground">Log Fuel & Litres</div>
                  <p className="text-[11px] text-muted-foreground mt-0.5">Pump receipt & cost</p>
                </div>
              </button>

              {/* Tile 4: Log Cost & Traffic Fines (Replaces Breakdown/SOS) */}
              <button
                type="button"
                onClick={handleAddCostFineClick}
                className="flex flex-col justify-between p-3.5 rounded-2xl border border-rose-500/30 bg-rose-500/5 hover:bg-rose-500/10 transition-all text-left group"
              >
                <div className="flex items-start justify-between w-full">
                  <div className="p-2 rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400">
                    <Receipt className="h-5 w-5" />
                  </div>
                  <Badge variant="outline" className="text-[10px] font-semibold text-rose-600 border-rose-500/30">
                    Cost & Fine
                  </Badge>
                </div>
                <div className="mt-2.5">
                  <div className="font-bold text-sm text-foreground">Add Cost / Fine</div>
                  <p className="text-[11px] text-muted-foreground mt-0.5">Upload risit & fines</p>
                </div>
              </button>
            </div>
            {/* Live status tracker for the driver's own money requests submitted on this device */}
            {myMoneyRequests.length > 0 && (
              <div className="rounded-2xl border border-border bg-card p-3.5 space-y-2.5 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                    <Banknote className="h-4 w-4 text-emerald-600" />
                    {t.myMoneyRequests} ({myMoneyRequests.length})
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={refreshingMoneyStatus}
                    onClick={async () => {
                      if (!id) return;
                      setRefreshingMoneyStatus(true);
                      try {
                        const fresh = await refreshQrMoneyStubsStatus(id);
                        setMyMoneyRequests(fresh);
                      } finally {
                        setRefreshingMoneyStatus(false);
                      }
                    }}
                    className="h-7 px-2 text-[11px] gap-1 text-muted-foreground"
                  >
                    <RefreshCw className={`h-3 w-3 ${refreshingMoneyStatus ? "animate-spin" : ""}`} />
                    {lang === "sw" ? "Sasisha" : "Refresh"}
                  </Button>
                </div>
                <div className="space-y-2">
                  {myMoneyRequests.slice(0, 3).map((mr) => (
                    <div
                      key={mr.id}
                      className="rounded-xl border border-border/70 bg-muted/20 p-2.5 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-[11px] text-foreground">
                          {mr.request_number}
                        </span>
                        <Badge
                          variant="outline"
                          className={`text-[10px] capitalize ${
                            mr.status === "disbursed"
                              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                              : mr.status === "approved"
                              ? "border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-400"
                              : mr.status === "rejected"
                              ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-400"
                              : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                          }`}
                        >
                          {mr.status === "disbursed" && <CheckCircle2 className="h-3 w-3 mr-1" />}
                          {mr.status === "pending" && <Clock className="h-3 w-3 mr-1" />}
                          {mr.status === "rejected" && <XCircle className="h-3 w-3 mr-1" />}
                          {mr.status}
                        </Badge>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-muted-foreground truncate">
                          {getDriverMoneyCategoryLabel(mr.category, lang)}
                        </span>
                        <span className="font-bold text-foreground shrink-0">
                          {mr.currency === "USD"
                            ? `USD ${Number(mr.amount).toLocaleString()}`
                            : formatMoney(Number(mr.amount))}
                        </span>
                      </div>
                      {mr.disbursement_reference && (
                        <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                          Paid Ref: {mr.disbursement_reference}
                        </p>
                      )}
                      {mr.status === "rejected" && mr.review_note && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">
                          Reason: {mr.review_note}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          /* Standard Pre-start inspection link for fixed factory machines */
          <Link
            to={inspectUrl}
            className="flex items-center justify-between rounded-2xl border border-primary/30 bg-primary-soft p-4 text-sm font-medium text-primary hover:border-primary/50"
          >
            <span className="flex items-center gap-2">
              <ClipboardCheck className="h-5 w-5" /> Daily Inspection
            </span>
            <ArrowRight className="h-4 w-4" />
          </Link>
        )}

        {/* Active Trip & Driver Cost Tracking (for vehicles & trailers) */}
        {isFleetAsset && (
          <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
            <div className="border-b border-border/60 bg-muted/40 p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Route className="h-5 w-5 text-primary" />
                  <span className="font-semibold text-sm">{t.activeTripTitle}</span>
                </div>
                {activeTrip ? (
                  <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20 border-0 text-xs">
                    In progress
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-xs text-muted-foreground">
                    No active trip
                  </Badge>
                )}
              </div>
            </div>

            {activeTrip ? (
              <div className="p-4 space-y-4">
                {/* Route and Driver details */}
                <div className="space-y-1.5 text-sm">
                  {(activeTrip.origin || activeTrip.destination) && (
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground text-xs">{t.tripRoute}:</span>
                      <span className="font-medium">{activeTrip.origin || "—"} → {activeTrip.destination || "—"}</span>
                    </div>
                  )}
                  {activeTrip.client_name && (
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">Client:</span>
                      <span className="font-semibold text-foreground truncate max-w-[220px]">
                        {activeTrip.client_name}
                      </span>
                    </div>
                  )}
                  {activeTrip.clean_cargo && (
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">Cargo:</span>
                      <span className="text-foreground truncate max-w-[220px]">
                        {activeTrip.clean_cargo}
                      </span>
                    </div>
                  )}
                  {activeTrip.purpose && !activeTrip.purpose.toLowerCase().startsWith("client:") && (
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">Purpose:</span>
                      <span className="text-foreground">{activeTrip.purpose}</span>
                    </div>
                  )}
                  {activeTrip.driver_name && (
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">{t.driver}:</span>
                      <div className="flex items-center gap-1.5">
                        <div className="relative h-6 w-6 rounded-full overflow-hidden border border-border/80 bg-muted shrink-0 shadow-2xs">
                          <CoverImage
                            value={activeTrip.driver_photo}
                            alt={activeTrip.driver_name}
                            className="h-full w-full object-cover object-center"
                            fallback={
                              <div className="h-full w-full bg-primary/10 text-primary font-bold text-[9px] flex items-center justify-center">
                                {activeTrip.driver_name.slice(0, 2).toUpperCase()}
                              </div>
                            }
                          />
                        </div>
                        <span className="font-medium text-foreground">{activeTrip.driver_name}</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Cost Calculation Summary */}
                <div className="rounded-xl border border-border bg-muted/20 p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>{t.fuelCost}:</span>
                    <span className="font-medium text-foreground">{formatMoney(Number(activeTrip.fuel_cost) || 0)}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <AlertOctagon className="h-3.5 w-3.5 text-rose-500" /> {t.finesCost}:
                    </span>
                    <span className="font-medium text-rose-600 dark:text-rose-400">
                      {formatMoney(Number(activeTrip.total_fines_cost) || 0)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <Receipt className="h-3.5 w-3.5 text-blue-500" /> {t.receiptsCost}:
                    </span>
                    <span className="font-medium text-blue-600 dark:text-blue-400">
                      {formatMoney(Number(activeTrip.total_receipts_cost) || 0)}
                    </span>
                  </div>
                  <div className="border-t border-border pt-2 flex items-center justify-between">
                    <span className="font-semibold text-xs text-foreground">{t.totalTripCost}:</span>
                    <span className="font-bold text-base text-primary">
                      {formatMoney(
                        (Number(activeTrip.fuel_cost) || 0) +
                        (Number(activeTrip.total_expenses_cost) || 0)
                      )}
                    </span>
                  </div>
                </div>

                {/* Action Buttons: Add Fine, Add Receipt, View List */}
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="border-rose-200 hover:bg-rose-50 dark:border-rose-900/60 dark:hover:bg-rose-950/40 text-rose-700 dark:text-rose-400 h-11 text-xs gap-1.5"
                    onClick={() => {
                      setExpenseDialogType("fine");
                      setExpenseDialogOpen(true);
                    }}
                  >
                    <AlertOctagon className="h-4 w-4 shrink-0 text-rose-600" />
                    <span className="truncate">{t.uploadFine}</span>
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    className="border-blue-200 hover:bg-blue-50 dark:border-blue-900/60 dark:hover:bg-blue-950/40 text-blue-700 dark:text-blue-400 h-11 text-xs gap-1.5"
                    onClick={() => {
                      setExpenseDialogType("receipt");
                      setExpenseDialogOpen(true);
                    }}
                  >
                    <Receipt className="h-4 w-4 shrink-0 text-blue-600" />
                    <span className="truncate">{t.uploadReceipt}</span>
                  </Button>

                  <Button
                    type="button"
                    variant="secondary"
                    className="col-span-2 h-10 text-xs gap-1.5"
                    onClick={() => setExpensesListOpen(true)}
                  >
                    <DollarSign className="h-3.5 w-3.5" />
                    {t.viewExpenses} ({activeTrip.expenses_count || 0})
                  </Button>
                </div>
              </div>
            ) : (
              <div className="p-4 text-center space-y-3">
                <p className="text-xs text-muted-foreground">{t.noActiveTrip}</p>
                <div className="flex flex-col sm:flex-row items-center justify-center gap-2">
                  <Button size="sm" variant="outline" className="gap-1.5 text-xs w-full sm:w-auto" onClick={handleStartTripClick}>
                    <Route className="h-3.5 w-3.5 text-primary" /> {t.startTrip}
                  </Button>
                  <Button size="sm" variant="outline" className="gap-1.5 text-xs w-full sm:w-auto text-rose-600 border-rose-500/30 hover:bg-rose-500/10" onClick={handleAddCostFineClick}>
                    <Receipt className="h-3.5 w-3.5" /> Add Cost / Fine
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Signed-in: role-aware quick actions */}
        {user && isOwnOrg && (
          <>
            {isFleetAsset ? (
              <details className="group rounded-2xl border border-border bg-card overflow-hidden">
                <summary className="cursor-pointer p-4 font-semibold text-xs text-muted-foreground flex items-center justify-between hover:bg-muted/40 transition-colors">
                  <span className="flex items-center gap-2">
                    <Wrench className="h-4 w-4 text-primary" />
                    Technician & Workshop Management Tools
                  </span>
                  <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
                </summary>
                <div className="p-4 pt-1 border-t border-border space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="outline" size="sm" className="gap-1.5 text-xs h-10" onClick={() => setLogOpen(true)}>
                      <Wrench className="h-3.5 w-3.5" /> Log Workshop Service
                    </Button>
                    <Button variant="outline" size="sm" className="gap-1.5 text-xs h-10" onClick={() => setReadingOpen(true)}>
                      <Gauge className="h-3.5 w-3.5" /> Calibrate Odometer
                    </Button>
                  </div>
                </div>
              </details>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <Button className="h-14 flex-col gap-1" onClick={() => setInspectOpen(true)}>
                  <ClipboardCheck className="h-4 w-4" />
                  <span className="text-[11px] leading-tight">{t.quickInspect}</span>
                </Button>
                <Button className="h-14 flex-col gap-1" onClick={() => setLogOpen(true)}>
                  <Wrench className="h-4 w-4" />
                  <span className="text-[11px] leading-tight">{t.logService}</span>
                </Button>
                <Button variant="outline" className="h-14 flex-col gap-1" onClick={() => setReadingOpen(true)}>
                  <Gauge className="h-4 w-4" />
                  <span className="text-[11px] leading-tight">{t.updateReading}</span>
                </Button>
                <Button variant="outline" className="h-14 flex-col gap-1" onClick={() => setFuelOpen(true)}>
                  <Fuel className="h-4 w-4" />
                  <span className="text-[11px] leading-tight">{t.logFuel}</span>
                </Button>
                <Button variant="outline" className="h-14 flex-col gap-1" onClick={() => { setShowFaultForm((v) => !v); setSubmitted(false); setSubmittedOffline(false); }}>
                  <AlertTriangle className="h-4 w-4 text-amber-500" />
                  <span className="text-[11px] leading-tight">{t.reportFault}</span>
                </Button>
                <Button variant="outline" className="h-14 flex-col gap-1 border-red-200 dark:border-red-900" onClick={() => { setShowAccidentForm((v) => !v); setIncidentSubmitted(false); setIncidentSubmittedOffline(false); }}>
                  <Siren className="h-4 w-4 text-red-600" />
                  <span className="text-[11px] leading-tight">{t.reportAccident}</span>
                </Button>
              </div>
            )}

            {myWOs.length > 0 && (
              <Section icon={<ClipboardList className="h-4 w-4" />} title={t.myWOs}>
                <ul className="divide-y divide-border">
                  {myWOs.map((w) => (
                    <li key={w.id} className="space-y-2 py-2 text-sm">
                      <div className="flex items-start justify-between gap-2">
                        <Link to={`/work-orders`} className="block flex-1">
                          <span className="font-medium">{w.wo_number ? `WO-${String(w.wo_number).padStart(4, "0")} · ` : ""}{w.title}</span>
                          <div className="text-xs text-muted-foreground capitalize">{w.status} · {w.priority}</div>
                        </Link>
                      </div>
                      <div className="flex gap-2">
                        {w.status === "open" && (
                          <Button size="sm" variant="outline" className="h-8" onClick={async () => {
                            const { error } = await supabase.from("work_orders").update({ status: "in_progress" }).eq("id", w.id);
                            if (error) return toast.error(error.message);
                            toast.success(t.started);
                            setMyWOs((prev) => prev.map((x) => x.id === w.id ? { ...x, status: "in_progress" } : x));
                          }}>{t.start}</Button>
                        )}
                        {w.status === "in_progress" && (
                          <Button size="sm" className="h-8" onClick={async () => {
                            const { error } = await supabase.from("work_orders").update({ status: "completed", completed_at: new Date().toISOString() }).eq("id", w.id);
                            if (error) return toast.error(error.message);
                            toast.success(t.completed);
                            setMyWOs((prev) => prev.filter((x) => x.id !== w.id));
                          }}>
                            <CheckCircle2 className="mr-1 h-3.5 w-3.5" />{t.complete}
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            {history.length > 0 && (
              <Section icon={<BookOpen className="h-4 w-4" />} title={t.recentHistory}>
                <ul className="divide-y divide-border">
                  {history.map((h) => (
                    <li key={h.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                      <span className="truncate">{h.title}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {h.performed_at ? format(new Date(h.performed_at), "d MMM yy") : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            {kb.length > 0 && (
              <Section icon={<BookOpen className="h-4 w-4" />} title={t.knowledge}>
                <ul className="divide-y divide-border">
                  {kb.map((k) => (
                    <li key={k.id} className="py-2 text-sm">
                      <span className="font-medium">{k.title}</span>
                      <span className="ml-2 text-xs text-muted-foreground capitalize">{k.category}</span>
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            <Link
              to={isFleetAsset ? `/fleet/vehicles/${machine.id}` : `/machines/${machine.id}`}
              className="flex items-center justify-between rounded-xl border border-border bg-card p-4 text-sm hover:border-primary/40"
            >
              <span className="font-medium">{t.full}</span>
              <ArrowRight className="h-4 w-4 text-muted-foreground" />
            </Link>
          </>
        )}

        {/* Quick Report Fault trigger button */}
        <div className="pt-1">
          <Button
            type="button"
            variant="outline"
            className="w-full h-11 border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/15 text-amber-900 dark:text-amber-200 gap-2 text-xs font-semibold shadow-xs transition-all"
            onClick={() => {
              const nextOpen = !showFaultForm;
              setShowFaultForm(nextOpen);
              setSubmitted(false);
              setSubmittedOffline(false);
              if (nextOpen) {
                setTimeout(() => {
                  document.getElementById("fault-report-section")?.scrollIntoView({ behavior: "smooth" });
                }, 50);
              }
            }}
          >
            <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
            <span>{t.reportFault} (Mechanical / Breakdown Issue)</span>
            <ChevronDown className={`h-4 w-4 ml-auto transition-transform ${showFaultForm ? "rotate-180" : ""}`} />
          </Button>
        </div>

        {/* Fault report form: opens cleanly when picked for fleet vehicles, always visible for anonymous plant machines */}
        {(showFaultForm || (!isFleetAsset && (!user || !isOwnOrg))) && (
          <div id="fault-report-section" className="rounded-2xl border border-border bg-card p-5 space-y-3 shadow-sm scroll-mt-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-amber-500" />
                <h2 className="font-semibold">{t.reportFault}</h2>
              </div>
              <Badge variant="outline" className="text-[10px] text-amber-600 border-amber-500/30">
                Maintenance
              </Badge>
            </div>
            {submitted ? (
              <div className={`flex items-start gap-2 rounded-lg p-3 text-sm ${submittedOffline ? "bg-amber-500/10 text-amber-700 dark:text-amber-400" : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"}`}>
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <p>{submittedOffline ? t.savedOffline : t.submitted}</p>
              </div>
            ) : (
              <>
                <input
                  type="text"
                  placeholder={t.yourName}
                  value={reporterName}
                  onChange={(e) => setReporterName(e.target.value)}
                  className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                />
                <input
                  type="tel"
                  placeholder={t.yourPhone}
                  value={reporterPhone}
                  onChange={(e) => setReporterPhone(e.target.value)}
                  className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                />
                <textarea
                  placeholder={t.whatHappened}
                  value={faultDesc}
                  onChange={(e) => setFaultDesc(e.target.value)}
                  rows={4}
                  className="w-full rounded-md border border-input bg-background p-3 text-sm"
                />
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">{t.severity}</label>
                  <select
                    value={faultSeverity}
                    onChange={(e) => setFaultSeverity(e.target.value)}
                    className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="minor">{t.severityMinor}</option>
                    <option value="major">{t.severityMajor}</option>
                    <option value="critical">{t.severityCritical}</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">{t.addPhoto}</label>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={(e) => setFaultPhoto(e.target.files?.[0] ?? null)}
                    className="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-2 file:text-sm"
                  />
                </div>
                <Button className="h-12 w-full" onClick={submitFault} disabled={submitting}>
                  {submitting ? t.submitting : t.submit}
                </Button>
              </>
            )}

            {!user && (
              <div className="mt-2 flex items-center justify-between rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                <span>{t.signInPrompt}</span>
                <Link to={`/login?next=/m/${machine.id}`} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                  <LogIn className="h-3.5 w-3.5" /> {t.signIn}
                </Link>
              </div>
            )}
          </div>
        )}

        {/* Accident/incident report form: only for fixed machinery/plant, completely removed for fleet vehicles */}
        {machine.category !== "Vehicle" && (!user || !isOwnOrg || showAccidentForm) && (
          <div className="rounded-2xl border border-red-200 bg-card p-5 space-y-3 dark:border-red-900">
            <div className="flex items-center gap-2">
              <Siren className="h-5 w-5 text-red-600" />
              <h2 className="font-semibold">{t.reportAccident}</h2>
            </div>
            {incidentSubmitted ? (
              <div className={`flex items-start gap-2 rounded-lg p-3 text-sm ${incidentSubmittedOffline ? "bg-amber-500/10 text-amber-700 dark:text-amber-400" : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"}`}>
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <p>{incidentSubmittedOffline ? t.savedOffline : t.accidentSubmitted}</p>
              </div>
            ) : (
              <>
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">{t.incidentType}</label>
                  <select
                    value={incidentType}
                    onChange={(e) => setIncidentType(e.target.value)}
                    className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="accident">{t.incidentAccident}</option>
                    <option value="injury">{t.incidentInjury}</option>
                    <option value="near_miss">{t.incidentNearMiss}</option>
                    <option value="property_damage">{t.incidentPropertyDamage}</option>
                    <option value="environmental">{t.incidentEnvironmental}</option>
                  </select>
                </div>
                <input
                  type="text"
                  placeholder={t.yourName}
                  value={reporterName}
                  onChange={(e) => setReporterName(e.target.value)}
                  className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                />
                <input
                  type="tel"
                  placeholder={t.yourPhone}
                  value={reporterPhone}
                  onChange={(e) => setReporterPhone(e.target.value)}
                  className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                />
                <textarea
                  placeholder={t.whatHappened}
                  value={incidentDesc}
                  onChange={(e) => setIncidentDesc(e.target.value)}
                  rows={4}
                  className="w-full rounded-md border border-input bg-background p-3 text-sm"
                />
                <input
                  type="text"
                  placeholder={t.whereItHappened}
                  value={incidentLocation}
                  onChange={(e) => setIncidentLocation(e.target.value)}
                  className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                />
                <input
                  type="text"
                  placeholder={t.whoWasInvolved}
                  value={personsInvolved}
                  onChange={(e) => setPersonsInvolved(e.target.value)}
                  className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                />
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">{t.severity}</label>
                  <select
                    value={incidentSeverity}
                    onChange={(e) => setIncidentSeverity(e.target.value)}
                    className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="minor">{t.severityMinor}</option>
                    <option value="major">{t.severityMajor}</option>
                    <option value="critical">{t.severityCritical}</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">{t.addPhoto}</label>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={(e) => setIncidentPhoto(e.target.files?.[0] ?? null)}
                    className="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-2 file:text-sm"
                  />
                </div>
                <Button className="h-12 w-full bg-red-600 hover:bg-red-700" onClick={submitAccident} disabled={submittingIncident}>
                  {submittingIncident ? t.submitting : t.submit}
                </Button>
              </>
            )}

            {!user && (
              <div className="mt-2 flex items-center justify-between rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                <span>{t.signInPrompt}</span>
                <Link to={`/login?next=/m/${machine.id}`} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                  <LogIn className="h-3.5 w-3.5" /> {t.signIn}
                </Link>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Driver Authentication Prompt Dialog */}
      <Dialog open={authPromptOpen} onOpenChange={setAuthPromptOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {authPromptAction === "fuel" ? (
                <Fuel className="h-5 w-5 text-blue-600" />
              ) : authPromptAction === "trip" ? (
                <Route className="h-5 w-5 text-primary" />
              ) : (
                <Receipt className="h-5 w-5 text-rose-600" />
              )}
              {authPromptAction === "fuel"
                ? "Driver Sign-In · Log Fuel"
                : authPromptAction === "trip"
                ? "Driver Sign-In · Start Trip"
                : "Active Trip & Driver Sign-In"}
            </DialogTitle>
            <DialogDescription className="text-xs pt-1">
              {authPromptAction === "fuel"
                ? "To record pump fuel charges and update vehicle odometer, please sign in with your driver or operator account."
                : authPromptAction === "trip"
                ? "To dispatch this vehicle and record trip kilometers, please sign in with your driver account."
                : "No active trip is currently in progress for this vehicle. Please sign in to start a trip and attach receipts and traffic fines."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 pt-2">
            <Button
              className="w-full h-11 text-sm font-semibold gap-2"
              onClick={() => {
                setAuthPromptOpen(false);
                setDriverModalOpen(true);
              }}
            >
              <UserCheck className="h-4 w-4" /> Fast Driver PIN Check-In
            </Button>
            <Button asChild variant="outline" className="w-full h-11 text-sm font-semibold">
              <Link to={`/login?next=/m/${machine?.id || ""}`}>
                <LogIn className="mr-2 h-4 w-4" /> Sign In with Password / Email
              </Link>
            </Button>
            <Button variant="ghost" className="w-full text-xs text-muted-foreground" onClick={() => setAuthPromptOpen(false)}>
              Cancel
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Quick Actions Dialogs */}
      {user && isOwnOrg && (
        <>
          <ServiceLogDialog
            open={logOpen}
            onOpenChange={setLogOpen}
            machines={[{ id: machine.id, name: machine.name }]}
            defaultMachineId={machine.id}
            onSaved={refreshMachineAndHistory}
          />
          <UpdateReadingDialog
            open={readingOpen}
            onOpenChange={setReadingOpen}
            machineId={machine.id}
            currentHours={machine.current_hours}
            onSaved={() => {
              (supabase as any).rpc("get_machine_public", { _machine_id: machine.id }).then(({ data }: any) => {
                if (data?.[0]) setMachine(data[0]);
              });
            }}
          />
          <StartInspectionDialog
            open={inspectOpen}
            onOpenChange={setInspectOpen}
            machineId={machine.id}
            machineCategory={machine.category}
          />
        </>
      )}

      {/* Trip & Fuel Dialogs (mounted whenever machine exists) */}
      {machine && isFleetAsset && (
        <QuickStartTripDialog
          open={tripOpen}
          onOpenChange={setTripOpen}
          machineId={machine.id}
          defaultDriverId={activeDriver?.id || qrDriver?.id}
          onSaved={refreshMachineAndHistory}
        />
      )}

      {machine && (
        <QuickFuelDialog
          open={fuelOpen}
          onOpenChange={setFuelOpen}
          machineId={machine.id}
          onSaved={refreshMachineAndHistory}
        />
      )}

      {/* Driver Cost, Fine & Receipt Upload Dialogs */}
      {machine && (
        <>
          <TripExpenseDialog
            open={expenseDialogOpen}
            onOpenChange={setExpenseDialogOpen}
            tripId={activeTrip?.trip_id || null}
            machineId={machine.id}
            orgId={machine.organisation_id}
            defaultType={expenseDialogType}
            onSaved={() => {
              loadActiveTrip();
              refreshMachineAndHistory();
            }}
          />
          <TripExpensesListDialog
            open={expensesListOpen}
            onOpenChange={setExpensesListOpen}
            tripId={activeTrip?.trip_id || null}
            machineId={machine.id}
            machineName={machine.name}
            driverName={activeTrip?.driver_name}
            fuelCost={activeTrip?.fuel_cost}
            orgId={machine.organisation_id}
            canManage={isOwnOrg}
            onExpenseChanged={() => {
              loadActiveTrip();
              refreshMachineAndHistory();
            }}
          />
        </>
      )}

      {/* Driver QR Ask for Money Dialog */}
      {machine && (
        <DriverMoneyRequestDialog
          open={moneyRequestOpen}
          onOpenChange={setMoneyRequestOpen}
          machine={{
            id: machine.id,
            name: machine.name,
            plate_number: machine.plate_number,
            make: machine.make,
            model: machine.model,
          }}
          tripId={activeTrip?.trip_id || null}
          defaultDriverId={activeDriver?.id || qrDriver?.id || null}
          defaultDriverName={activeDriver?.full_name || qrDriver?.name || reporterName || ""}
          defaultDriverPhone={activeDriver?.phone || reporterPhone || ""}
          lang={lang}
          onSubmitted={() => {
            if (id) {
              setMyMoneyRequests(getSavedQrMoneyStubs(id));
            }
          }}
        />
      )}

      {/* Driver Fast Check-in Modal */}
      <DriverSignInModal
        open={driverModalOpen}
        onOpenChange={setDriverModalOpen}
        organisationId={machine?.organisation_id}
        currentVehiclePlate={machine?.plate_number}
        lang={lang}
        onDriverSelected={(session) => {
          setActiveDriver(session);
          if (session.full_name) setReporterName(session.full_name);
          if (session.phone) setReporterPhone(session.phone);
        }}
      />
    </div>
  );
}

function Section({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
        {icon} {title}
      </div>
      {children}
    </div>
  );
}
