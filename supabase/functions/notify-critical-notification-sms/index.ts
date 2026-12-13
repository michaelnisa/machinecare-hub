// Sends an immediate SMS for critical notifications & critical GPS security alarms
// (SOS panic, power cut/tamper, RF jamming, crash, fuel theft).
//
// Auth models:
//  1) Authenticated user JWT + { notificationId } -> verified via caller-scoped RLS
//  2) Internal service_role JWT (or matching x-ingest-secret) from GPS Bridge / telemetry-ingest
//     -> supports { notificationId?, organisation_id, title, message, severity, recipients? }

import { createClient } from 'npm:@supabase/supabase-js@2'
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const INGEST_SECRET = (Deno.env.get('TELEMETRY_INGEST_SECRET') || '').trim()

async function sendSms(to: string, message: string): Promise<{ ok: boolean; detail: string }> {
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/send-sms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SERVICE_KEY}` },
      body: JSON.stringify({ to, message }),
    })
    const text = await res.text()
    if (!res.ok) console.error('send-sms failed', to, text)
    return { ok: res.ok, detail: `HTTP ${res.status}: ${text}` }
  } catch (e) {
    console.error('send-sms threw', e)
    return { ok: false, detail: `threw: ${(e as Error)?.message ?? e}` }
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  const authHeader = req.headers.get('Authorization') || ''
  const ingestHeader = (req.headers.get('x-ingest-secret') || '').trim()
  const bearerToken = authHeader.replace(/^Bearer\s+/i, '').trim()

  const isServiceCaller =
    (SERVICE_KEY && bearerToken === SERVICE_KEY) ||
    (INGEST_SECRET && ingestHeader === INGEST_SECRET)

  if (!authHeader && !isServiceCaller) {
    return new Response(JSON.stringify({ error: 'Missing Authorization header' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  let body: any
  try {
    body = await req.json()
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON in request body' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_KEY)
  const notificationId: string | undefined = body.notificationId || body.notification_id

  let orgId: string | null = null
  let title = ''
  let description = ''
  let machineName: string | null = null
  let extraRecipients: string[] = Array.isArray(body.recipients) ? body.recipients : []

  if (isServiceCaller && !notificationId) {
    // Direct internal GPS Bridge / telemetry-ingest critical alarm path
    orgId = body.organisation_id ? String(body.organisation_id) : null
    title = String(body.title || 'Critical Fleet Security Alert')
    description = String(body.message || body.description || '')
    if (!orgId) {
      return new Response(JSON.stringify({ error: 'organisation_id or notificationId is required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }
    if (body.vehicle_id) {
      const { data: mach } = await supabase
        .from('machines')
        .select('name, plate_number')
        .eq('id', body.vehicle_id)
        .eq('organisation_id', orgId)
        .maybeSingle()
      if (mach) machineName = mach.plate_number || mach.name
    }
  } else {
    if (!notificationId) {
      return new Response(JSON.stringify({ error: 'notificationId is required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // Use service client when invoked internally by GPS Bridge/Ingest, else caller-scoped RLS client
    const lookupClient = isServiceCaller
      ? supabase
      : createClient(SUPABASE_URL, ANON_KEY, {
          global: { headers: { Authorization: authHeader } },
        })

    const { data: notif, error: notifError } = await lookupClient
      .from('maintenance_notifications')
      .select('id, organisation_id, machine_id, title, description, severity, sms_alert_sent_at, sms_text, sms_error, machines(name, plate_number)')
      .eq('id', notificationId)
      .maybeSingle()

    if (notifError) {
      return new Response(JSON.stringify({ error: notifError.message }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }
    if (!notif) {
      return new Response(JSON.stringify({ error: 'Notification not found' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }
    if (notif.severity !== 'critical') {
      return new Response(JSON.stringify({ error: 'Only critical notifications page out an SMS' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }
    if (notif.sms_alert_sent_at && !notif.sms_error) {
      return new Response(JSON.stringify({ ok: true, alreadySent: true, smsText: notif.sms_text ?? null }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    orgId = notif.organisation_id
    title = notif.title
    description = notif.description ?? ''
    const mObj = notif.machines as any
    machineName = mObj?.plate_number || mObj?.name || null
  }

  const { error: rateLimitError } = await supabase.rpc('enforce_rate_limit', {
    _bucket: `critical_notification_sms_org:${orgId}`,
    _max_count: 30,
    _window_minutes: 60,
  })
  if (rateLimitError) {
    return new Response(JSON.stringify({ error: 'Too many critical alerts for this organisation right now' }), {
      status: 429,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  const [{ data: org }, { data: alertRule }] = await Promise.all([
    supabase.from('organisations').select('name').eq('id', orgId).maybeSingle(),
    supabase.from('gps_alert_rules').select('sms_recipients').eq('organisation_id', orgId).maybeSingle(),
  ])

  const { data: managerRoles } = await supabase
    .from('user_roles')
    .select('user_id')
    .eq('organisation_id', orgId)
    .in('role', ['owner', 'manager'])
  const managerIds = [...new Set((managerRoles ?? []).map((r: any) => r.user_id))]
  const { data: managerProfiles } = managerIds.length
    ? await supabase.from('profiles').select('phone').in('id', managerIds)
    : { data: [] }

  const phones = new Set<string>()
  for (const p of managerProfiles ?? []) {
    if (p.phone) phones.add(String(p.phone).trim())
  }
  for (const r of [...extraRecipients, ...(Array.isArray(alertRule?.sms_recipients) ? alertRule.sms_recipients : [])]) {
    if (r && String(r).trim().length >= 9) phones.add(String(r).trim())
  }

  const heading = machineName ? `${title} — ${machineName}` : title
  const smsText = `MachineCare CRITICAL: ${heading}. ${description} (${org?.name ?? 'MachineCare'})`.slice(0, 300)

  let smsSent = 0
  const details: string[] = []
  for (const phone of phones) {
    const result = await sendSms(phone, smsText)
    if (result.ok) smsSent++
    details.push(`${phone}: ${result.detail}`)
  }

  if (notificationId) {
    await supabase
      .from('maintenance_notifications')
      .update({
        sms_alert_sent_at: new Date().toISOString(),
        sms_text: smsText,
        sms_recipients_count: phones.size,
        sms_error: smsSent > 0 ? null : (phones.size === 0 ? 'No owner/manager has a phone on file' : details.join(' | ')),
      })
      .eq('id', notificationId)
  }

  return new Response(JSON.stringify({ ok: true, recipients: phones.size, smsSent, smsText, details }), {
    status: 200,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
})
