// Supabase Edge Function: Server-Side Cached Reverse Geocoding
// Endpoint: POST /functions/v1/gps-reverse-geocode { lat, lng }
// Caches coordinates rounded to 4 decimals (~11m grid) in public.gps_geocode_cache
// so fleet maps & stop tables never violate OpenStreetMap Nominatim's 1 req/s rate limit.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabase = createClient(supabaseUrl, serviceKey);

    const body = await req.json().catch(() => ({}));
    const lat = Number(body?.lat);
    const lng = Number(body?.lng);

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return new Response(JSON.stringify({ error: "Valid lat and lng required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const coordKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;

    // 1. Check PostgreSQL cache first
    const { data: cached } = await supabase
      .from("gps_geocode_cache")
      .select("address, cached_at")
      .eq("coord_key", coordKey)
      .maybeSingle();

    if (cached?.address && Date.now() - new Date(cached.cached_at).getTime() < CACHE_TTL_MS) {
      return new Response(JSON.stringify({ address: cached.address, cached: true }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // 2. Lookup via BigDataCloud free reverse geocode (high rate-limit) with Nominatim fallback
    let address = "";
    let provider = "bigdatacloud";

    try {
      const bdcRes = await fetch(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat.toFixed(5)}&longitude=${lng.toFixed(5)}&localityLanguage=en`,
        { signal: AbortSignal.timeout(4000) }
      );
      if (bdcRes.ok) {
        const d = await bdcRes.json();
        const parts = [d.locality, d.city, d.principalSubdivision, d.countryName].filter(
          (v, idx, arr) => v && arr.indexOf(v) === idx
        );
        if (parts.length > 0) address = parts.join(", ");
      }
    } catch {
      // Fallback below
    }

    if (!address) {
      provider = "nominatim";
      try {
        const nomRes = await fetch(
          `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(5)}&lon=${lng.toFixed(5)}&zoom=16`,
          {
            headers: {
              Accept: "application/json",
              "User-Agent": "MachineCareTracking/2.0 (support@machinecare.co.tz)",
            },
            signal: AbortSignal.timeout(5000),
          }
        );
        if (nomRes.ok) {
          const d = await nomRes.json();
          const addr = d?.address || {};
          const parts = [
            addr.road || addr.neighbourhood || addr.suburb,
            addr.city || addr.town || addr.village || addr.county,
            addr.state || addr.region,
          ].filter(Boolean);
          address = parts.length > 0 ? parts.join(", ") : d?.display_name?.split(",").slice(0, 3).join(", ") || "";
        }
      } catch {
        // Fallback to coords
      }
    }

    if (!address) {
      address = `${lat.toFixed(4)}°, ${lng.toFixed(4)}°`;
    } else {
      await supabase.from("gps_geocode_cache").upsert(
        {
          coord_key: coordKey,
          address,
          provider,
          cached_at: new Date().toISOString(),
        },
        { onConflict: "coord_key" }
      );
    }

    return new Response(JSON.stringify({ address, cached: false, provider }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    console.error("gps-reverse-geocode error:", err);
    return new Response(JSON.stringify({ error: "Reverse geocode failed" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
