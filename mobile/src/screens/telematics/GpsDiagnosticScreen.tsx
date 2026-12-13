import React, { useState, useEffect, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from "react-native";
import { supabase } from "../../config/supabase";
import { colors, radii, spacing } from "../../theme";
import { Card } from "../../components/Card";
import {
  ArrowLeft,
  Zap,
  RotateCw,
  Signal,
  Key,
  Navigation,
  Shield,
  Power,
  Radio,
} from "lucide-react-native";

interface GpsDiagnosticScreenProps {
  initialImei?: string;
  initialPlate?: string;
  onBack: () => void;
}

interface LiveDiagnosticState {
  vehicleId: string | null;
  deviceId: string | null;
  protocol: string;
  model: string;
  connectivityMode: string;
  simCarrier: string | null;
  satellites: number | null;
  hdop: number | null;
  latitude: number | null;
  longitude: number | null;
  altitude: number | null;
  speedKmh: number;
  ignition: boolean | null;
  externalVoltageV: number | null;
  externalPowerConnected: boolean | null;
  internalBatteryV: number | null;
  internalBatteryPct: number | null;
  gsmSignal: number | null;
  recordedAt: string | null;
  isOnline: boolean;
  engineImmobilized: boolean;
  relayStatusText: string | null;
}

const EMPTY_STATE: LiveDiagnosticState = {
  vehicleId: null,
  deviceId: null,
  protocol: "teltonika",
  model: "GPS Tracker",
  connectivityMode: "cellular",
  simCarrier: null,
  satellites: null,
  hdop: null,
  latitude: null,
  longitude: null,
  altitude: null,
  speedKmh: 0,
  ignition: null,
  externalVoltageV: null,
  externalPowerConnected: null,
  internalBatteryV: null,
  internalBatteryPct: null,
  gsmSignal: null,
  recordedAt: null,
  isOnline: false,
  engineImmobilized: false,
  relayStatusText: null,
};

export const GpsDiagnosticScreen: React.FC<GpsDiagnosticScreenProps> = ({
  initialImei,
  initialPlate,
  onBack,
}) => {
  const [loading, setLoading] = useState(true);
  const [dispatchingCmd, setDispatchingCmd] = useState(false);
  const [plate, setPlate] = useState(initialPlate || "");
  const [imei, setImei] = useState(initialImei || "");
  const [telemetry, setTelemetry] = useState<LiveDiagnosticState>(EMPTY_STATE);

  const refreshDiagnostics = useCallback(async () => {
    setLoading(true);
    try {
      let deviceRow: any = null;
      let vehicleRow: any = null;

      if (initialImei || imei) {
        const cleanImei = (initialImei || imei).trim();
        const { data: dev } = await (supabase as any)
          .from("gps_devices")
          .select(
            "id, imei, protocol, model, manufacturer, connectivity_mode, sim_carrier, engine_immobilized, relay_output_state, last_communication_at"
          )
          .eq("imei", cleanImei)
          .maybeSingle();
        if (dev) {
          deviceRow = dev;
          const { data: activeAssign } = await (supabase as any)
            .from("vehicle_gps_assignments")
            .select("vehicle_id")
            .eq("device_id", dev.id)
            .eq("status", "active")
            .maybeSingle();
          if (activeAssign?.vehicle_id) {
            const { data: v } = await supabase
              .from("machines")
              .select("id, name, plate_number, telematics_imei")
              .eq("id", activeAssign.vehicle_id)
              .maybeSingle();
            if (v) vehicleRow = v;
          }
        }
      }

      if (!vehicleRow && (initialPlate || plate)) {
        const q = (initialPlate || plate).trim();
        const { data: v } = await supabase
          .from("machines")
          .select("id, name, plate_number, telematics_imei")
          .or(`plate_number.ilike.%${q}%,name.ilike.%${q}%`)
          .limit(1)
          .maybeSingle();
        if (v) {
          vehicleRow = v;
          if (!deviceRow && v.telematics_imei) {
            const { data: dev } = await (supabase as any)
              .from("gps_devices")
              .select(
                "id, imei, protocol, model, manufacturer, connectivity_mode, sim_carrier, engine_immobilized, relay_output_state, last_communication_at"
              )
              .eq("imei", v.telematics_imei)
              .maybeSingle();
            if (dev) deviceRow = dev;
          }
        }
      }

      if (vehicleRow) {
        setPlate(vehicleRow.plate_number || vehicleRow.name);
      }
      if (deviceRow?.imei) {
        setImei(deviceRow.imei);
      }

      let posRow: any = null;
      let latestCmd: any = null;
      if (vehicleRow?.id) {
        const [{ data: pos }, { data: cmd }] = await Promise.all([
          (supabase as any)
            .from("latest_vehicle_positions")
            .select("*")
            .eq("vehicle_id", vehicleRow.id)
            .maybeSingle(),
          (supabase as any)
            .from("gps_commands")
            .select("command_type, status, response_message, created_at")
            .eq("vehicle_id", vehicleRow.id)
            .in("command_type", ["engineStop", "engineResume"])
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
        ]);
        posRow = pos;
        latestCmd = cmd;
      }

      const lastTs = posRow?.recorded_at || deviceRow?.last_communication_at || null;
      const ageMs = lastTs ? Date.now() - new Date(lastTs).getTime() : Infinity;
      const offlineLimitMs = deviceRow?.connectivity_mode === "satellite" ? 12 * 3600000 : 2 * 3600000;
      const isOnline = Number.isFinite(ageMs) && ageMs < offlineLimitMs;

      const extV =
        posRow?.external_voltage_v != null
          ? Number(posRow.external_voltage_v)
          : posRow?.battery_voltage != null && Number(posRow.battery_voltage) > 6
          ? Number(posRow.battery_voltage)
          : null;

      const intV =
        posRow?.internal_battery_v != null
          ? Number(posRow.internal_battery_v)
          : posRow?.battery_voltage != null && Number(posRow.battery_voltage) <= 6
          ? Number(posRow.battery_voltage)
          : null;

      const intPct =
        posRow?.internal_battery_pct != null ? Number(posRow.internal_battery_pct) : null;

      setTelemetry({
        vehicleId: vehicleRow?.id || null,
        deviceId: deviceRow?.id || null,
        protocol: deviceRow?.protocol || "teltonika",
        model: [deviceRow?.manufacturer, deviceRow?.model].filter(Boolean).join(" ") || "GPS Tracker",
        connectivityMode: deviceRow?.connectivity_mode || posRow?.connection_mode || "cellular",
        simCarrier: deviceRow?.sim_carrier || null,
        satellites: posRow?.satellite_count != null ? Number(posRow.satellite_count) : null,
        hdop: posRow?.hdop != null ? Number(posRow.hdop) : null,
        latitude: posRow?.latitude != null ? Number(posRow.latitude) : null,
        longitude: posRow?.longitude != null ? Number(posRow.longitude) : null,
        altitude: posRow?.altitude != null ? Number(posRow.altitude) : null,
        speedKmh: posRow?.speed_kmh != null ? Number(posRow.speed_kmh) : 0,
        ignition: posRow?.ignition != null ? Boolean(posRow.ignition) : null,
        externalVoltageV: extV,
        externalPowerConnected:
          posRow?.external_power != null ? Boolean(posRow.external_power) : null,
        internalBatteryV: intV,
        internalBatteryPct: intPct,
        gsmSignal: posRow?.gsm_signal != null ? Number(posRow.gsm_signal) : null,
        recordedAt: lastTs,
        isOnline,
        engineImmobilized: Boolean(deviceRow?.engine_immobilized),
        relayStatusText: latestCmd
          ? `${latestCmd.command_type}: ${latestCmd.status}${
              latestCmd.response_message ? ` (${latestCmd.response_message})` : ""
            }`
          : null,
      });
    } catch (e) {
      console.warn("Diagnostics refresh error:", e);
    } finally {
      setLoading(false);
    }
  }, [initialImei, initialPlate, imei, plate]);

  useEffect(() => {
    void refreshDiagnostics();
  }, [refreshDiagnostics]);

  // Live Realtime refresh when new GPS ping arrives
  useEffect(() => {
    if (!telemetry.vehicleId) return;
    const ch = supabase
      .channel(`mobile-diag-${telemetry.vehicleId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "latest_vehicle_positions",
          filter: `vehicle_id=eq.${telemetry.vehicleId}`,
        },
        () => void refreshDiagnostics()
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(ch);
    };
  }, [telemetry.vehicleId, refreshDiagnostics]);

  const dispatchCommand = async (commandType: "engineStop" | "engineResume" | "positionSingle") => {
    if (!telemetry.vehicleId) {
      Alert.alert("Hakuna Gari", "Tracker hii bado haijafungwa kwenye gari.");
      return;
    }
    setDispatchingCmd(true);
    try {
      const { data, error } = await supabase.functions.invoke("gps-command-dispatch", {
        body: {
          vehicle_id: telemetry.vehicleId,
          command_type: commandType,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      if (data?.deferred) {
        Alert.alert(
          "Amri Imewekwa Kwenye Speed Guard",
          data.message ||
            "Gari linatembea (>10 km/h). Relay itakata umeme moja kwa moja gari likishuka chini ya 10 km/h."
        );
      } else if (data?.status === "queued_offline") {
        Alert.alert(
          "Tracker Offline — Amri Imehifadhiwa",
          data.message || "Traccar imehifadhi amri na itaituma mara tu kifaa kikipata mtandao."
        );
      } else {
        Alert.alert(
          "Amri Imetumwa Kwenye Traccar",
          data?.message || `Command ${commandType} dispatched successfully.`
        );
      }
      await refreshDiagnostics();
    } catch (e: any) {
      Alert.alert("Amri Imeshindikana", e?.message || "Imeshindwa kutuma amri kwenda Traccar.");
    } finally {
      setDispatchingCmd(false);
    }
  };

  const handleToggleRelay = () => {
    const nextCut = !telemetry.engineImmobilized;
    Alert.alert(
      nextCut ? "Kata Umeme wa Gari (Cut Fuel Relay)" : "Rejesha Umeme (Restore Engine)",
      nextCut
        ? `Tahadhari: Hii itatuma amri halisi ya Teltonika/Traccar kukata DOUT1 relay (${plate}). Kasi ya sasa: ${Math.round(
            telemetry.speedKmh
          )} km/h.`
        : `Unataka kutuma amri ya kurejesha umeme wa starter/mafuta kwenye ${plate}?`,
      [
        { text: "Ghairi", style: "cancel" },
        {
          text: nextCut ? "Kata Umeme Sasa" : "Rejesha Umeme",
          style: nextCut ? "destructive" : "default",
          onPress: () => void dispatchCommand(nextCut ? "engineStop" : "engineResume"),
        },
      ]
    );
  };

  const fixLabel =
    telemetry.satellites == null
      ? "No Fix Yet"
      : telemetry.satellites >= 8
      ? "3D Lock"
      : telemetry.satellites >= 4
      ? "2D Fix"
      : "Searching";

  const alternatorLabel =
    telemetry.externalPowerConnected === false
      ? "POWER CUT!"
      : telemetry.externalVoltageV == null
      ? "Awaiting reading"
      : telemetry.externalVoltageV >= 26.0 ||
        (telemetry.externalVoltageV >= 13.5 && telemetry.externalVoltageV < 18)
      ? "Charging (Alternator)"
      : telemetry.externalVoltageV >= 11.8
      ? "Battery Standby"
      : "Low Voltage";

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={onBack} activeOpacity={0.7}>
          <ArrowLeft size={20} color={colors.text} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Telematics Live Diagnostics</Text>
          <Text style={styles.headerSub}>
            {plate || "No Vehicle"} • IMEI: {imei || "—"}
          </Text>
        </View>
        <TouchableOpacity
          style={styles.refreshBtn}
          onPress={() => void refreshDiagnostics()}
          disabled={loading}
        >
          {loading ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <RotateCw size={18} color={colors.primary} />
          )}
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Overall Status Banner (100% Real Data) */}
        <Card style={[styles.bannerCard, !telemetry.isOnline && styles.bannerCardOffline]}>
          <View style={styles.bannerRow}>
            <View
              style={[
                styles.pulseDot,
                { backgroundColor: telemetry.isOnline ? colors.emerald : colors.rose },
              ]}
            />
            <Text
              style={[
                styles.bannerText,
                { color: telemetry.isOnline ? colors.emerald : colors.rose },
              ]}
            >
              {telemetry.isOnline
                ? "TRACKER ONLINE & TELEMETRY LIVE"
                : telemetry.recordedAt
                ? "TRACKER OFFLINE / STALE SIGNAL"
                : "WAITING FOR FIRST HARDWARE PACKET"}
            </Text>
          </View>
          <Text style={styles.serverInfo}>
            {telemetry.model} • Protocol: {telemetry.protocol.toUpperCase()} • Last Ping:{" "}
            {telemetry.recordedAt ? new Date(telemetry.recordedAt).toLocaleString() : "Never received"}
          </Text>
        </Card>

        {/* 1. GPS Satellite Fix */}
        <Card style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <Navigation size={18} color={colors.primary} />
            <Text style={styles.sectionTitle}>1. GPS Satellite Navigation Fix</Text>
          </View>

          <View style={styles.gridRow}>
            <View style={styles.statBox}>
              <Text style={styles.statLabel}>Satelaiti</Text>
              <Text
                style={[
                  styles.statValue,
                  {
                    color:
                      telemetry.satellites != null && telemetry.satellites >= 6
                        ? colors.emerald
                        : colors.textMuted,
                  },
                ]}
              >
                {telemetry.satellites != null ? `${telemetry.satellites} Sats` : "—"}
              </Text>
            </View>

            <View style={styles.statBox}>
              <Text style={styles.statLabel}>Aina ya Fix</Text>
              <Text style={styles.statValue}>{fixLabel}</Text>
            </View>

            <View style={styles.statBox}>
              <Text style={styles.statLabel}>Usahihi (HDOP)</Text>
              <Text style={styles.statValue}>
                {telemetry.hdop != null ? telemetry.hdop.toFixed(1) : "—"}
              </Text>
            </View>
          </View>

          <View style={styles.coordBox}>
            <Text style={styles.coordLabel}>Majira ya GPS (Coordinates &amp; Speed):</Text>
            <Text style={styles.coordValue}>
              {telemetry.latitude != null && telemetry.longitude != null
                ? `${telemetry.latitude.toFixed(6)}, ${telemetry.longitude.toFixed(6)} · ${Math.round(
                    telemetry.speedKmh
                  )} km/h${telemetry.altitude != null ? ` · ${Math.round(telemetry.altitude)}m` : ""}`
                : "Inasubiri GPS lock kutoka kifaa..."}
            </Text>
          </View>

          <TouchableOpacity
            style={styles.pingBtn}
            disabled={dispatchingCmd || !telemetry.vehicleId}
            onPress={() => void dispatchCommand("positionSingle")}
          >
            <Radio size={14} color={colors.primary} />
            <Text style={styles.pingBtnText}>Omba GPS Packet Sasa (getgps)</Text>
          </TouchableOpacity>
        </Card>

        {/* 2. Ignition / ACC Wire Test */}
        <Card style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <Key size={18} color={colors.amber} />
            <Text style={styles.sectionTitle}>2. ACC / Ignition Wire Splice Test</Text>
          </View>

          <View style={styles.accContainer}>
            <View
              style={[
                styles.accBadge,
                telemetry.ignition === true
                  ? styles.accBadgeOn
                  : telemetry.ignition === false
                  ? styles.accBadgeOff
                  : styles.accBadgeUnknown,
              ]}
            >
              <Power size={20} color="#FFF" />
              <Text style={styles.accBadgeText}>
                {telemetry.ignition === true
                  ? "IGNITION ON (ACC DETECTED)"
                  : telemetry.ignition === false
                  ? "IGNITION OFF (0V KEY OFF)"
                  : "NO ACC SIGNAL YET"}
              </Text>
            </View>
            <Text style={styles.accInstruction}>
              Zungusha ufunguo wa gari kwenye Dashboard kisha bonyeza Refresh kuthibitisha waya ya ACC inasoma sahihi kwenye Teltonika I/O #239.
            </Text>
          </View>
        </Card>

        {/* 3. Dual Power & Battery Voltages */}
        <Card style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <Zap size={18} color={colors.blue} />
            <Text style={styles.sectionTitle}>3. External 12V/24V &amp; Internal Backup Cell</Text>
          </View>

          <View style={styles.gridRow}>
            <View style={styles.statBox}>
              <Text style={styles.statLabel}>External Vehicle Power</Text>
              <Text
                style={[
                  styles.statValue,
                  {
                    color:
                      telemetry.externalPowerConnected === false
                        ? colors.rose
                        : telemetry.externalVoltageV != null
                        ? colors.emerald
                        : colors.textMuted,
                  },
                ]}
              >
                {telemetry.externalVoltageV != null
                  ? `${telemetry.externalVoltageV.toFixed(2)} V`
                  : "—"}
              </Text>
            </View>

            <View style={styles.statBox}>
              <Text style={styles.statLabel}>Power State</Text>
              <Text
                style={[
                  styles.statValue,
                  {
                    color:
                      telemetry.externalPowerConnected === false
                        ? colors.rose
                        : colors.text,
                  },
                ]}
              >
                {alternatorLabel}
              </Text>
            </View>
          </View>

          <View style={styles.backupRow}>
            <Text style={styles.backupLabel}>Tracker Internal 3.7V LiPo:</Text>
            <Text style={styles.backupValue}>
              {telemetry.internalBatteryV != null
                ? `${telemetry.internalBatteryV.toFixed(2)} V`
                : "—"}
              {telemetry.internalBatteryPct != null
                ? ` (${Math.round(telemetry.internalBatteryPct)}%)`
                : ""}
            </Text>
          </View>
        </Card>

        {/* 4. GSM Signal */}
        <Card style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <Signal size={18} color={colors.text} />
            <Text style={styles.sectionTitle}>4. GSM / Satellite Link</Text>
          </View>

          <View style={styles.gsmRow}>
            <Text style={styles.gsmLabel}>GSM Signal / RSSI:</Text>
            <Text style={styles.gsmValue}>
              {telemetry.gsmSignal != null ? String(telemetry.gsmSignal) : "Awaiting reading"}
            </Text>
          </View>

          <View style={styles.gsmRow}>
            <Text style={styles.gsmLabel}>SIM Carrier &amp; Mode:</Text>
            <Text style={styles.gsmValue}>
              {telemetry.simCarrier || "Unset"} ({telemetry.connectivityMode.toUpperCase()})
            </Text>
          </View>
        </Card>

        {/* 5. Remote Relay Immobilizer Test (Live Traccar Dispatch!) */}
        <Card style={[styles.sectionCard, telemetry.engineImmobilized && styles.sectionCardAlert]}>
          <View style={styles.sectionHeader}>
            <Shield
              size={18}
              color={telemetry.engineImmobilized ? colors.rose : colors.textMuted}
            />
            <Text style={styles.sectionTitle}>5. Remote Engine Immobilizer (DOUT1)</Text>
          </View>

          <Text style={styles.relayDesc}>
            Tuma amri halisi kupitia Traccar Codec 12 (setdigout 1/0) na Speed Guard (&le;10 km/h).
          </Text>

          {telemetry.relayStatusText && (
            <Text style={styles.relayAudit}>Last command: {telemetry.relayStatusText}</Text>
          )}

          <TouchableOpacity
            style={[
              styles.relayToggleBtn,
              telemetry.engineImmobilized
                ? styles.relayToggleBtnRestore
                : styles.relayToggleBtnCut,
              (dispatchingCmd || !telemetry.vehicleId) && { opacity: 0.6 },
            ]}
            onPress={handleToggleRelay}
            disabled={dispatchingCmd || !telemetry.vehicleId}
            activeOpacity={0.8}
          >
            {dispatchingCmd ? (
              <ActivityIndicator size="small" color="#FFF" />
            ) : (
              <Text style={styles.relayToggleBtnText}>
                {telemetry.engineImmobilized
                  ? "REJESHA UMEME (RESTORE ENGINE)"
                  : "KATA UMEME (CUT DOUT1 RELAY)"}
              </Text>
            )}
          </TouchableOpacity>
        </Card>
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
  headerSub: {
    fontSize: 12,
    color: colors.textMuted,
  },
  refreshBtn: {
    padding: spacing.xs,
  },
  scrollContent: {
    padding: spacing.md,
    gap: spacing.md,
    paddingBottom: spacing.xxxl,
  },
  bannerCard: {
    backgroundColor: colors.emerald + "18",
    borderColor: colors.emerald,
    gap: 4,
  },
  bannerCardOffline: {
    backgroundColor: colors.rose + "14",
    borderColor: colors.rose,
  },
  bannerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  pulseDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  bannerText: {
    fontSize: 12,
    fontWeight: "900",
    letterSpacing: 0.5,
  },
  serverInfo: {
    fontSize: 11,
    color: colors.textMuted,
  },
  sectionCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  sectionCardAlert: {
    borderColor: colors.rose,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: "800",
    color: colors.text,
  },
  gridRow: {
    flexDirection: "row",
    gap: spacing.xs,
  },
  statBox: {
    flex: 1,
    backgroundColor: colors.background,
    padding: spacing.xs,
    borderRadius: radii.sm,
    alignItems: "center",
  },
  statLabel: {
    fontSize: 10,
    color: colors.textMuted,
    textAlign: "center",
  },
  statValue: {
    fontSize: 12,
    fontWeight: "800",
    color: colors.text,
    marginTop: 2,
    textAlign: "center",
  },
  coordBox: {
    backgroundColor: colors.background,
    padding: spacing.xs,
    borderRadius: radii.sm,
    marginTop: 2,
  },
  coordLabel: {
    fontSize: 10,
    color: colors.textMuted,
  },
  coordValue: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.text,
    fontFamily: "monospace",
    marginTop: 2,
  },
  pingBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: radii.sm,
    paddingVertical: 8,
    marginTop: 4,
  },
  pingBtnText: {
    color: colors.primary,
    fontWeight: "700",
    fontSize: 12,
  },
  accContainer: {
    gap: spacing.xs,
  },
  accBadge: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 12,
    borderRadius: radii.md,
  },
  accBadgeOn: {
    backgroundColor: colors.emerald,
  },
  accBadgeOff: {
    backgroundColor: colors.rose,
  },
  accBadgeUnknown: {
    backgroundColor: colors.textDim,
  },
  accBadgeText: {
    color: "#FFF",
    fontWeight: "900",
    fontSize: 13,
    letterSpacing: 0.5,
  },
  accInstruction: {
    fontSize: 11,
    color: colors.textMuted,
    lineHeight: 16,
  },
  backupRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    backgroundColor: colors.background,
    padding: spacing.xs,
    borderRadius: radii.sm,
  },
  backupLabel: {
    fontSize: 11,
    color: colors.textMuted,
  },
  backupValue: {
    fontSize: 11,
    fontWeight: "700",
    color: colors.text,
  },
  gsmRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 3,
    borderBottomWidth: 1,
    borderColor: colors.border,
  },
  gsmLabel: {
    fontSize: 12,
    color: colors.textMuted,
  },
  gsmValue: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.text,
  },
  relayDesc: {
    fontSize: 12,
    color: colors.textMuted,
    lineHeight: 16,
  },
  relayAudit: {
    fontSize: 11,
    fontFamily: "monospace",
    color: colors.primary,
  },
  relayToggleBtn: {
    paddingVertical: 12,
    borderRadius: radii.md,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  relayToggleBtnCut: {
    backgroundColor: colors.rose,
  },
  relayToggleBtnRestore: {
    backgroundColor: colors.emerald,
  },
  relayToggleBtnText: {
    color: "#FFF",
    fontWeight: "900",
    fontSize: 13,
  },
});
