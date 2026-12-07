import { supabase } from "@/integrations/supabase/client";
import { parseDriver, type FleetDriver } from "@/lib/fleet-metadata";

export type CustomerOrderStatus = "pending" | "dispatched" | "completed" | "cancelled";

export interface CustomerOrderRequest {
  id: string;
  organisation_id: string;
  order_number: string;
  order_date: string;
  client_name: string;
  truck_id?: string | null;
  truck_number: string;
  trailer_id?: string | null;
  trailer_number?: string | null;
  driver_id?: string | null;
  driver_full_name: string;
  driver_license_number?: string | null;
  driver_passport?: string | null;
  driver_phone?: string | null;
  origin?: string | null;
  destination?: string | null;
  cargo_description?: string | null;
  notes?: string | null;
  status: CustomerOrderStatus;
  created_by?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface CreateCustomerOrderInput {
  organisation_id: string;
  order_number?: string;
  order_date: string;
  client_name: string;
  truck_id?: string | null;
  truck_number: string;
  trailer_id?: string | null;
  trailer_number?: string | null;
  driver_id?: string | null;
  driver_full_name: string;
  driver_license_number?: string | null;
  driver_passport?: string | null;
  driver_phone?: string | null;
  origin?: string | null;
  destination?: string | null;
  cargo_description?: string | null;
  notes?: string | null;
  status?: CustomerOrderStatus;
  created_by?: string | null;
}

/**
 * Pure helper that extracts the auto-filled driver KYC fields from a Driver Management record.
 */
export function extractDriverOrderAutofill(driver: FleetDriver | null | undefined): {
  driver_id: string | null;
  driver_full_name: string;
  driver_license_number: string;
  driver_passport: string;
  driver_phone: string;
} {
  if (!driver) {
    return {
      driver_id: null,
      driver_full_name: "",
      driver_license_number: "",
      driver_passport: "",
      driver_phone: "",
    };
  }
  return {
    driver_id: driver.id,
    driver_full_name: (driver.full_name || "").trim(),
    driver_license_number: (driver.license_number || driver.licence_number || "").trim(),
    driver_passport: (driver.passport_number || "").trim(),
    driver_phone: (driver.phone || "").trim(),
  };
}

/**
 * Generates the next sequential Customer Order Request reference number (e.g. COR-2026-0001).
 */
export function generateNextOrderNumber(existing: { order_number?: string | null }[], dateStr?: string): string {
  const year = (dateStr || new Date().toISOString().slice(0, 10)).slice(0, 4);
  const prefix = `COR-${year}-`;
  let maxSeq = 0;
  for (const item of existing) {
    const num = String(item?.order_number || "").trim().toUpperCase();
    if (num.startsWith(prefix)) {
      const parsed = parseInt(num.slice(prefix.length), 10);
      if (Number.isFinite(parsed) && parsed > maxSeq) maxSeq = parsed;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(4, "0")}`;
}

export async function listCustomerOrderRequests(organisationId: string): Promise<CustomerOrderRequest[]> {
  const { data, error } = await (supabase as any)
    .from("customer_order_requests")
    .select("*")
    .eq("organisation_id", organisationId)
    .order("order_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data || []) as CustomerOrderRequest[];
}

export async function createCustomerOrderRequest(
  input: CreateCustomerOrderInput
): Promise<CustomerOrderRequest> {
  const payload = {
    organisation_id: input.organisation_id,
    order_number: (input.order_number || "").trim() || `COR-${new Date().getFullYear()}-${String(Date.now()).slice(-4)}`,
    order_date: input.order_date || new Date().toISOString().slice(0, 10),
    client_name: input.client_name.trim(),
    truck_id: input.truck_id || null,
    truck_number: input.truck_number.trim().toUpperCase(),
    trailer_id: input.trailer_id || null,
    trailer_number: input.trailer_number?.trim() ? input.trailer_number.trim().toUpperCase() : null,
    driver_id: input.driver_id || null,
    driver_full_name: input.driver_full_name.trim(),
    driver_license_number: input.driver_license_number?.trim() || null,
    driver_passport: input.driver_passport?.trim() || null,
    driver_phone: input.driver_phone?.trim() || null,
    origin: input.origin?.trim() || null,
    destination: input.destination?.trim() || null,
    cargo_description: input.cargo_description?.trim() || null,
    notes: input.notes?.trim() || null,
    status: input.status || "pending",
    created_by: input.created_by || null,
  };

  const { data, error } = await (supabase as any)
    .from("customer_order_requests")
    .insert(payload)
    .select("*")
    .single();

  if (error) throw error;
  return data as CustomerOrderRequest;
}

export async function updateCustomerOrderRequest(
  id: string,
  patch: Partial<CreateCustomerOrderInput>
): Promise<CustomerOrderRequest> {
  const cleanPatch: Record<string, any> = {
    updated_at: new Date().toISOString(),
  };
  if (patch.order_number !== undefined) cleanPatch.order_number = patch.order_number.trim();
  if (patch.order_date !== undefined) cleanPatch.order_date = patch.order_date;
  if (patch.client_name !== undefined) cleanPatch.client_name = patch.client_name.trim();
  if (patch.truck_id !== undefined) cleanPatch.truck_id = patch.truck_id || null;
  if (patch.truck_number !== undefined) cleanPatch.truck_number = patch.truck_number.trim().toUpperCase();
  if (patch.trailer_id !== undefined) cleanPatch.trailer_id = patch.trailer_id || null;
  if (patch.trailer_number !== undefined) cleanPatch.trailer_number = patch.trailer_number?.trim() ? patch.trailer_number.trim().toUpperCase() : null;
  if (patch.driver_id !== undefined) cleanPatch.driver_id = patch.driver_id || null;
  if (patch.driver_full_name !== undefined) cleanPatch.driver_full_name = patch.driver_full_name.trim();
  if (patch.driver_license_number !== undefined) cleanPatch.driver_license_number = patch.driver_license_number?.trim() || null;
  if (patch.driver_passport !== undefined) cleanPatch.driver_passport = patch.driver_passport?.trim() || null;
  if (patch.driver_phone !== undefined) cleanPatch.driver_phone = patch.driver_phone?.trim() || null;
  if (patch.origin !== undefined) cleanPatch.origin = patch.origin?.trim() || null;
  if (patch.destination !== undefined) cleanPatch.destination = patch.destination?.trim() || null;
  if (patch.cargo_description !== undefined) cleanPatch.cargo_description = patch.cargo_description?.trim() || null;
  if (patch.notes !== undefined) cleanPatch.notes = patch.notes?.trim() || null;
  if (patch.status !== undefined) cleanPatch.status = patch.status;

  const { data, error } = await (supabase as any)
    .from("customer_order_requests")
    .update(cleanPatch)
    .eq("id", id)
    .select("*")
    .single();

  if (error) throw error;
  return data as CustomerOrderRequest;
}

export async function deleteCustomerOrderRequest(id: string): Promise<void> {
  const { error } = await (supabase as any)
    .from("customer_order_requests")
    .delete()
    .eq("id", id);
  if (error) throw error;
}

/**
 * Loads all registered drivers from Driver Management with full parsed KYC metadata
 * (full_name, license_number, passport_number, phone, assigned_vehicle).
 */
export async function loadRegisteredDriversForOrder(organisationId: string): Promise<FleetDriver[]> {
  const { data, error } = await (supabase as any)
    .from("drivers")
    .select("*")
    .eq("organisation_id", organisationId)
    .order("full_name", { ascending: true });

  if (error) throw error;
  return (data || []).map((row: any, idx: number) => parseDriver(row, idx));
}
