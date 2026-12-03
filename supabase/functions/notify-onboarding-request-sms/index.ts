import { createClient } from 'npm:@supabase/supabase-js@2'
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const ADMIN_PHONE = Deno.env.get('ONBOARDING_ADMIN_PHONE') || '+255764190999'

async function sendSms(to: string, message: string): Promise<{ ok: boolean }> {
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/send-sms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SERVICE_KEY}` },
      body: JSON.stringify({ to, message }),
    })
    if (!res.ok) console.error('send-sms failed', res.status, await res.text())
    return { ok: res.ok }
  } catch (e) {
    console.error('send-sms threw', e)
    return { ok: false }
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  try {
    const body = await req.json().catch(() => ({}))
    const requestId = typeof body.request_id === 'string' ? body.request_id.trim() : ''
    const rawContact = typeof body.contact === 'string' ? body.contact.trim().slice(0, 80) : ''

    const supabase = createClient(SUPABASE_URL, SERVICE_KEY)

    // Rate-limit globally and per-IP/contact to prevent SMS flooding / billing exhaustion
    const clientIp =
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      req.headers.get('cf-connecting-ip') ||
      'unknown'

    const [{ error: globalRlErr }, { error: ipRlErr }] = await Promise.all([
      supabase.rpc('enforce_rate_limit', {
        _bucket: 'onboarding_sms_global',
        _max_count: 15,
        _window_minutes: 60,
      }),
      supabase.rpc('enforce_rate_limit', {
        _bucket: `onboarding_sms_ip:${clientIp}`,
        _max_count: 3,
        _window_minutes: 60,
      }),
    ])

    if (globalRlErr || ipRlErr) {
      return new Response(JSON.stringify({ error: 'Too many requests. Please try again later.' }), {
        status: 429,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // Require a real, recently inserted onboarding_requests row (prevents arbitrary text SMS abuse)
    let reqRow: any = null
    const fifteenMinAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString()

    if (requestId) {
      const { data } = await supabase
        .from('onboarding_requests')
        .select('id, name, contact, company, industry, created_at')
        .eq('id', requestId)
        .gte('created_at', fifteenMinAgo)
        .maybeSingle()
      reqRow = data
    } else if (rawContact) {
      const { data } = await supabase
        .from('onboarding_requests')
        .select('id, name, contact, company, industry, created_at')
        .eq('contact', rawContact)
        .gte('created_at', fifteenMinAgo)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      reqRow = data
    }

    if (!reqRow) {
      return new Response(JSON.stringify({ error: 'Valid recent onboarding request not found' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // One-time idempotency lock per onboarding request row
    const { error: onceErr } = await supabase.rpc('enforce_rate_limit', {
      _bucket: `onboarding_sms_once:${reqRow.id}`,
      _max_count: 1,
      _window_minutes: 1440,
    })
    if (onceErr) {
      return new Response(JSON.stringify({ success: true, alreadyNotified: true }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const smsMessage = `New MachineCare Request!\nName: ${String(reqRow.name || '').slice(0, 60)}\nCompany: ${String(reqRow.company || '').slice(0, 60)}\nContact: ${String(reqRow.contact || '').slice(0, 40)}\nIndustry: ${String(reqRow.industry || 'N/A').slice(0, 60)}`.slice(0, 300)

    const result = await sendSms(ADMIN_PHONE, smsMessage)

    return new Response(JSON.stringify({ success: result.ok }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (error) {
    console.error('Error handling onboarding request SMS:', error)
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
