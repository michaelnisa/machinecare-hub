import React, { useState, useEffect, useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from "react-native";
import { supabase } from "../../config/supabase";
import { colors, radii, spacing } from "../../theme";
import { Card } from "../../components/Card";
import {
  ArrowLeft,
  Radio,
  ScanBarcode,
  Truck,
  CheckCircle2,
  Cpu,
  AlertTriangle,
} from "lucide-react-native";

interface TrackerPairingScreenProps {
  onBack: () => void;
  onNavigateDiagnostics?: (imei: string, plate: string) => void;
}

const POPULAR_TRACKERS = [
  {
    name: "Teltonika FMC920 / FMC130 (4G)",
    manufacturer: "Teltonika",
    model: "FMC920 4G",
    protocol: "teltonika",
    protoLabel: "Codec 8E · Port 5027",
  },
  {
    name: "Teltonika FMB920 (2G Compact)",
    manufacturer: "Teltonika",
    model: "FMB920 2G",
    protocol: "teltonika",
    protoLabel: "Codec 8 · Port 5027",
  },
  {
    name: "Concox / Jimi IoT VL103 / GT06",
    manufacturer: "Jimi IoT",
    model: "VL103 / GT06",
    protocol: "gt06",
    protoLabel: "GT06 · Port 5023",
  },
  {
    name: "SinoTrack ST-901 (H02)",
    manufacturer: "SinoTrack",
    model: "ST-901 4G",
    protocol: "h02",
    protoLabel: "H02 · Port 5013",
  },
  {
    name: "Ruptela Pro5 / Trace5",
    manufacturer: "Ruptela",
    model: "Pro5 4G",
    protocol: "ruptela",
    protoLabel: "Ruptela · Port 5046",
  },
  {
    name: "Coban GPS103 / TK103",
    manufacturer: "Coban",
    model: "GPS103 / TK103",
    protocol: "gps103",
    protoLabel: "GPS103 · Port 5001",
  },
  {
    name: "Suntech ST4310",
    manufacturer: "Suntech",
    model: "ST4310 4G",
    protocol: "suntech",
    protoLabel: "Suntech · Port 5011",
  },
];

function validateLuhnImei(raw: string): { valid: boolean; reason?: string } {
  const clean = raw.trim().replace(/[\s-]/g, "");
  if (!/^\d{15}$/.test(clean)) {
    return { valid: false, reason: "IMEI lazima iwe tarakimu 15 kamili (digits only)." };
  }
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    let digit = parseInt(clean.charAt(i), 10);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  if (sum % 10 !== 0) {
    return { valid: false, reason: "IMEI Luhn checksum si sahihi — kagua namba kwenye stika ya kifaa." };
  }
  return { valid: true };
}

export const TrackerPairingScreen: React.FC<TrackerPairingScreenProps> = ({
  onBack,
  onNavigateDiagnostics,
}) => {
  const [orgId, setOrgId] = useState<string | null>(null);
  const [techName, setTechName] = useState<string>("Field Technician");
  const [imei, setImei] = useState("");
  const [plate, setPlate] = useState("");
  const [selectedTracker, setSelectedTracker] = useState(POPULAR_TRACKERS[0]);
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [matchedVehicle, setMatchedVehicle] = useState<any>(null);
  const [loadingVehicles, setLoadingVehicles] = useState(true);
  const [pairing, setPairing] = useState(false);

  const imeiCheck = useMemo(() => {
    if (!imei.trim()) return null;
    return validateLuhnImei(imei);
  }, [imei]);

  useEffect(() => {
    const fetchContextAndVehicles = async () => {
      try {
        setLoadingVehicles(true);
        const {
          data: { user },
        } = await supabase.auth.getUser();

        let activeOrgId: string | null = null;
        if (user?.id) {
          const { data: prof } = await supabase
            .from("profiles")
            .select("organisation_id, full_name")
            .eq("id", user.id)
            .maybeSingle();
          if (prof?.organisation_id) activeOrgId = prof.organisation_id;
          if (prof?.full_name) setTechName(prof.full_name);
        }
        setOrgId(activeOrgId);

        let query = supabase
          .from("machines")
          .select("id, organisation_id, name, plate_number, telematics_imei, make, model, notes")
          .order("plate_number", { ascending: true })
          .limit(120);

        if (activeOrgId) {
          query = query.eq("organisation_id", activeOrgId);
        }

        const { data } = await query;
        if (data) setVehicles(data);
      } catch (e) {
        console.warn("Failed to load vehicles:", e);
      } finally {
        setLoadingVehicles(false);
      }
    };
    void fetchContextAndVehicles();
  }, []);

  const searchVehicle = (term: string) => {
    setPlate(term);
    const q = term.trim().toLowerCase();
    if (!q) {
      setMatchedVehicle(null);
      return;
    }
    const found = vehicles.find(
      (v) =>
        (v.plate_number || "").toLowerCase().includes(q) ||
        (v.name || "").toLowerCase().includes(q)
    );
    setMatchedVehicle(found || null);
  };

  const handlePairTracker = async () => {
    const cleanImei = imei.trim().replace(/[\s-]/g, "");
    const check = validateLuhnImei(cleanImei);
    if (!check.valid) {
      Alert.alert("Nambari ya IMEI", check.reason || "Tafadhali ingiza IMEI sahihi (tarakimu 15).");
      return;
    }
    if (!matchedVehicle) {
      Alert.alert("Chagua Gari", "Tafadhali chagua au andika namba ya gari inayohusika.");
      return;
    }

    const targetOrgId = orgId || matchedVehicle.organisation_id;
    if (!targetOrgId) {
      Alert.alert("Hitilafu", "Organisation haijatambulika. Tafadhali ingia tena kwenye akaunti.");
      return;
    }

    try {
      setPairing(true);
      const now = new Date().toISOString();

      // 1. Find existing gps_devices record for this IMEI or register a new one
      const { data: existingDev, error: lookupErr } = await (supabase as any)
        .from("gps_devices")
        .select("id, organisation_id")
        .eq("imei", cleanImei)
        .maybeSingle();

      if (lookupErr) throw lookupErr;

      let deviceId: string;
      if (existingDev?.id) {
        if (existingDev.organisation_id && existingDev.organisation_id !== targetOrgId) {
          throw new Error("IMEI hii tayari imesajiliwa kwenye kampuni nyingine.");
        }
        deviceId = existingDev.id;
        await (supabase as any)
          .from("gps_devices")
          .update({
            manufacturer: selectedTracker.manufacturer,
            model: selectedTracker.model,
            protocol: selectedTracker.protocol,
            status: "active",
            updated_at: now,
          })
          .eq("id", deviceId);
      } else {
        const { data: insertedDev, error: insertErr } = await (supabase as any)
          .from("gps_devices")
          .insert({
            organisation_id: targetOrgId,
            imei: cleanImei,
            name: `${selectedTracker.manufacturer} ${matchedVehicle.plate_number || matchedVehicle.name}`,
            manufacturer: selectedTracker.manufacturer,
            model: selectedTracker.model,
            protocol: selectedTracker.protocol,
            connectivity_mode: "cellular",
            status: "active",
          })
          .select("id")
          .single();

        if (insertErr) throw insertErr;
        deviceId = insertedDev.id;
      }

      // 2. Archive any previous active assignment for this device OR this vehicle
      await Promise.all([
        (supabase as any)
          .from("vehicle_gps_assignments")
          .update({ status: "historical", removed_at: now })
          .eq("device_id", deviceId)
          .eq("status", "active"),
        (supabase as any)
          .from("vehicle_gps_assignments")
          .update({ status: "historical", removed_at: now })
          .eq("vehicle_id", matchedVehicle.id)
          .eq("status", "active"),
      ]);

      // 3. Create active vehicle_gps_assignments link (required by Traccar Bridge & Live Map)
      const { error: assignErr } = await (supabase as any)
        .from("vehicle_gps_assignments")
        .insert({
          organisation_id: targetOrgId,
          device_id: deviceId,
          vehicle_id: matchedVehicle.id,
          installed_at: now,
          technician_name: techName,
          installation_location: "Field Mobile App Pairing",
          installation_notes: `Paired via MachineCare Mobile (${selectedTracker.name})`,
          status: "active",
        });

      if (assignErr) throw assignErr;

      // 4. Mirror IMEI onto machines (without forging telematics_last_at!)
      let notesObj: any = {};
      try {
        if (matchedVehicle.notes) notesObj = JSON.parse(matchedVehicle.notes);
      } catch {
        notesObj = {};
      }
      notesObj.telematics_imei = cleanImei;
      notesObj.telematics = {
        ...(notesObj.telematics || {}),
        imei: cleanImei,
        protocol: selectedTracker.protocol,
      };

      const { error: machineErr } = await supabase
        .from("machines")
        .update({
          telematics_imei: cleanImei,
          notes: JSON.stringify(notesObj),
        })
        .eq("id", matchedVehicle.id);

      if (machineErr) throw machineErr;

      // 5. Mark any unmapped ping resolved & trigger immediate Traccar server device sync
      await Promise.allSettled([
        (supabase as any)
          .from("gps_unmapped_pings")
          .update({ organisation_id: targetOrgId, resolved_device_id: deviceId })
          .eq("imei", cleanImei),
        supabase.functions.invoke("gps-command-dispatch", {
          body: { action: "sync_device", device_id: deviceId },
        }),
      ]);

      Alert.alert(
        "Tracker Imefungwa Kikamilifu!",
        `Kifaa cha ${selectedTracker.manufacturer} (IMEI: ${cleanImei}) kimesajiliwa kwenye Traccar na kuunganishwa na ${matchedVehicle.plate_number || matchedVehicle.name}.`,
        [
          {
            text: "Angalia Live Diagnostics",
            onPress: () =>
              onNavigateDiagnostics?.(cleanImei, matchedVehicle.plate_number || matchedVehicle.name),
          },
          { text: "Sawa", style: "cancel" },
        ]
      );
    } catch (e: any) {
      Alert.alert("Hitilafu ya Kuunganisha", e?.message || "Failed to pair tracker.");
    } finally {
      setPairing(false);
    }
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={onBack} activeOpacity={0.7}>
          <ArrowLeft size={20} color={colors.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>GPS Tracker Field Pairing</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Step 1: Scan / Enter IMEI */}
        <Card style={styles.sectionCard}>
          <View style={styles.stepHeader}>
            <View style={styles.stepBadge}>
              <Text style={styles.stepNum}>1</Text>
            </View>
            <Text style={styles.stepTitle}>Scan au Weka IMEI ya GPS Tracker</Text>
          </View>

          <View style={styles.inputRow}>
            <ScanBarcode size={20} color={colors.primary} />
            <TextInput
              style={styles.textInput}
              placeholder="Weka IMEI tarakimu 15 kutoka kwenye kifaa"
              placeholderTextColor={colors.textDim}
              keyboardType="numeric"
              maxLength={15}
              value={imei}
              onChangeText={setImei}
            />
          </View>

          {imeiCheck && (
            <View style={styles.validationRow}>
              {imeiCheck.valid ? (
                <CheckCircle2 size={14} color={colors.emerald} />
              ) : (
                <AlertTriangle size={14} color={colors.rose} />
              )}
              <Text
                style={[
                  styles.validationText,
                  { color: imeiCheck.valid ? colors.emerald : colors.rose },
                ]}
              >
                {imeiCheck.valid
                  ? "IMEI sahihi (15 digits, Luhn checksum OK)"
                  : imeiCheck.reason}
              </Text>
            </View>
          )}
        </Card>

        {/* Step 2: Tracker Model & Hardware Protocol */}
        <Card style={styles.sectionCard}>
          <View style={styles.stepHeader}>
            <View style={styles.stepBadge}>
              <Text style={styles.stepNum}>2</Text>
            </View>
            <Text style={styles.stepTitle}>Aina ya Kifaa (Hardware Model)</Text>
          </View>

          <View style={styles.modelGrid}>
            {POPULAR_TRACKERS.map((t) => {
              const active = selectedTracker.name === t.name;
              return (
                <TouchableOpacity
                  key={t.name}
                  style={[styles.modelPill, active && styles.modelPillActive]}
                  onPress={() => setSelectedTracker(t)}
                >
                  <Cpu size={14} color={active ? colors.primary : colors.textMuted} />
                  <View>
                    <Text style={[styles.modelName, active && styles.modelNameActive]}>
                      {t.name}
                    </Text>
                    <Text style={styles.modelProto}>{t.protoLabel}</Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        </Card>

        {/* Step 3: Match Truck Plate */}
        <Card style={styles.sectionCard}>
          <View style={styles.stepHeader}>
            <View style={styles.stepBadge}>
              <Text style={styles.stepNum}>3</Text>
            </View>
            <Text style={styles.stepTitle}>Funga Kwenye Gari (Vehicle Plate)</Text>
          </View>

          <View style={styles.inputRow}>
            <Truck size={18} color={colors.blue} />
            <TextInput
              style={styles.textInput}
              placeholder="Andika namba ya gari (mf. T 428 DXY)..."
              placeholderTextColor={colors.textDim}
              value={plate}
              onChangeText={searchVehicle}
              autoCapitalize="characters"
            />
          </View>

          {loadingVehicles ? (
            <ActivityIndicator size="small" color={colors.primary} style={{ marginVertical: 8 }} />
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.plateScroll}>
              {vehicles.slice(0, 12).map((v) => {
                const p = v.plate_number || v.name;
                const isSelected = matchedVehicle?.id === v.id;
                return (
                  <TouchableOpacity
                    key={v.id}
                    style={[styles.plateChip, isSelected && styles.plateChipActive]}
                    onPress={() => {
                      setPlate(p);
                      setMatchedVehicle(v);
                    }}
                  >
                    <Text style={[styles.plateChipText, isSelected && styles.plateChipTextActive]}>
                      {p}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}

          {matchedVehicle && (
            <View style={styles.matchedCard}>
              <CheckCircle2 size={18} color={colors.emerald} />
              <View style={{ flex: 1 }}>
                <Text style={styles.matchedPlate}>
                  {matchedVehicle.plate_number || matchedVehicle.name}
                </Text>
                <Text style={styles.matchedSub}>
                  {[matchedVehicle.make, matchedVehicle.model].filter(Boolean).join(" ") || "Fleet Vehicle"}
                  {matchedVehicle.telematics_imei
                    ? ` • Replacing IMEI: ${matchedVehicle.telematics_imei}`
                    : " • Ready for first binding"}
                </Text>
              </View>
            </View>
          )}
        </Card>

        {/* Pair Action Button */}
        <TouchableOpacity
          style={[
            styles.pairBtn,
            (!imeiCheck?.valid || !matchedVehicle || pairing) && styles.pairBtnDisabled,
          ]}
          onPress={handlePairTracker}
          disabled={!imeiCheck?.valid || !matchedVehicle || pairing}
          activeOpacity={0.8}
        >
          {pairing ? (
            <ActivityIndicator size="small" color="#FFF" />
          ) : (
            <>
              <Radio size={18} color="#FFF" />
              <Text style={styles.pairBtnText}>Funga &amp; Sync Tracker Kwenye Traccar</Text>
            </>
          )}
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  backBtn: {
    padding: spacing.xs,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: colors.text,
  },
  scrollContent: {
    padding: spacing.md,
    gap: spacing.md,
    paddingBottom: spacing.xxxl,
  },
  sectionCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  stepHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  stepBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.primary,
    justifyContent: "center",
    alignItems: "center",
  },
  stepNum: {
    color: "#FFF",
    fontSize: 12,
    fontWeight: "900",
  },
  stepTitle: {
    fontSize: 13,
    fontWeight: "800",
    color: colors.text,
  },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.sm,
    gap: spacing.xs,
  },
  textInput: {
    flex: 1,
    color: colors.text,
    fontSize: 14,
    paddingVertical: 9,
    fontFamily: "monospace",
  },
  validationRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  validationText: {
    fontSize: 11,
    fontWeight: "600",
    flex: 1,
  },
  modelGrid: {
    gap: spacing.xs,
  },
  modelPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.sm,
    paddingVertical: 8,
    borderRadius: radii.sm,
  },
  modelPillActive: {
    backgroundColor: colors.primary + "18",
    borderColor: colors.primary,
  },
  modelName: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.textMuted,
  },
  modelNameActive: {
    color: colors.primary,
    fontWeight: "800",
  },
  modelProto: {
    fontSize: 10,
    color: colors.textDim,
  },
  plateScroll: {
    flexDirection: "row",
    gap: spacing.xs,
  },
  plateChip: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: radii.md,
    marginRight: 6,
  },
  plateChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  plateChipText: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.text,
    fontFamily: "monospace",
  },
  plateChipTextActive: {
    color: "#FFF",
  },
  matchedCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    backgroundColor: colors.emerald + "15",
    borderWidth: 1,
    borderColor: colors.emerald,
    borderRadius: radii.sm,
    padding: spacing.sm,
    marginTop: 4,
  },
  matchedPlate: {
    fontSize: 14,
    fontWeight: "900",
    color: colors.emerald,
    fontFamily: "monospace",
  },
  matchedSub: {
    fontSize: 11,
    color: colors.textMuted,
  },
  pairBtn: {
    backgroundColor: colors.primary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    marginTop: spacing.xs,
  },
  pairBtnDisabled: {
    opacity: 0.5,
  },
  pairBtnText: {
    color: "#FFF",
    fontWeight: "800",
    fontSize: 14,
  },
});
