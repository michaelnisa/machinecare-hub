import { createClient } from 'npm:@supabase/supabase-js@2'
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  try {
  let body: any = {}
  try {
    body = await req.json()
  } catch (_) {}

  const token = body?.token
  if (!token) {
    return new Response(
      JSON.stringify({ error: 'Missing invite token' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }

  const adminClient = createClient(SUPABASE_URL, SERVICE_KEY)

  // 1. Fetch invite by token
  const { data: invite, error: inviteError } = await adminClient
    .from('org_invites')
    .select('*, organisations:organisation_id(name)')
    .eq('token', token)
    .eq('status', 'pending')
    .maybeSingle()

  if (inviteError || !invite) {
    return new Response(
      JSON.stringify({ error: 'This invite link is invalid, already accepted, or revoked.' }),
      { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }

  if (new Date(invite.expires_at) < new Date()) {
    return new Response(
      JSON.stringify({ error: 'This invite has expired. Please ask your administrator to send a new one.' }),
      { status: 410, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }

  const orgId = invite.organisation_id
  const orgName = (invite.organisations as any)?.name || 'the organisation'
  const dbAssignedRole = invite.role
  const deptLower = String(invite.department || '').toLowerCase().trim()
  const assignedRole =
    dbAssignedRole === 'hr' || dbAssignedRole === 'accountant' || dbAssignedRole === 'owner' || dbAssignedRole === 'manager'
      ? dbAssignedRole
      : deptLower === 'hr' || deptLower.includes('human resource')
      ? 'hr'
      : deptLower === 'finance' || deptLower === 'accounting' || deptLower.includes('account')
      ? 'accountant'
      : dbAssignedRole

  const authHeader = req.headers.get('Authorization')

  // Flow A: User is already signed in
  if (authHeader) {
    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    })
    const { data: { user }, error: authError } = await userClient.auth.getUser()

    if (user && !authError) {
      if (user.email && invite.email.toLowerCase() !== user.email.toLowerCase()) {
        return new Response(
          JSON.stringify({
            error: `This invite was issued to ${invite.email}, but you are currently signed in as ${user.email}.`,
          }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const invitePosition = (invite as any).position || body.position || null
      const profilePayloadA: Record<string, any> = {
        id: user.id,
        organisation_id: orgId,
        department: invite.department || body.department || null,
        full_name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'User',
        role: assignedRole,
      }
      if (invitePosition) profilePayloadA.position = invitePosition
      const { error: profErrA } = await adminClient
        .from('profiles')
        .upsert(profilePayloadA, { onConflict: 'id' })
      if (profErrA && /position|role/i.test(profErrA.message || '')) {
        delete profilePayloadA.position
        delete profilePayloadA.role
        await adminClient.from('profiles').upsert(profilePayloadA, { onConflict: 'id' })
      }

      const { error: rErrA } = await adminClient.from('user_roles').upsert(
        {
          user_id: user.id,
          organisation_id: orgId,
          role: assignedRole,
        },
        { onConflict: 'user_id,organisation_id' }
      )
      if (
        rErrA &&
        /invalid input value for enum app_role/i.test(rErrA.message || '') &&
        (assignedRole === 'hr' || assignedRole === 'accountant')
      ) {
        await adminClient.from('user_roles').upsert(
          {
            user_id: user.id,
            organisation_id: orgId,
            role: 'technician',
          },
          { onConflict: 'user_id,organisation_id' }
        )
      }

      await adminClient.from('org_invites').update({
        status: 'accepted',
        accepted_at: new Date().toISOString(),
        accepted_by: user.id,
        accepted_by_name: user.user_metadata?.full_name || user.email,
      }).eq('id', invite.id)

      return new Response(
        JSON.stringify({
          success: true,
          organisation_id: orgId,
          organisation_name: orgName,
          role: assignedRole,
          department: invite.department,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }
  }

  // Flow B: User is not signed in, setting password directly via invite
  const password = body.password ? String(body.password).trim() : ''
  if (!password || password.length < 6) {
    return new Response(
      JSON.stringify({ error: 'Please choose a password with at least 6 characters.' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }

  const fullName = body.full_name ? String(body.full_name).trim() : invite.email.split('@')[0]
  const inviteDepartment = invite.department || body.department || null
  const invitePosition = (invite as any).position || body.position || null
  let userId: string | null = null

  // Create user directly with auto-confirmed email
  const { data: createData, error: createError } = await adminClient.auth.admin.createUser({
    email: invite.email,
    password,
    email_confirm: true,
    user_metadata: {
      full_name: fullName,
      organisation_id: orgId,
      organisation_name: orgName,
      role: assignedRole,
      department: inviteDepartment,
      ...(invitePosition ? { position: invitePosition } : {}),
    },
  })

  if (!createError && createData?.user) {
    userId = createData.user.id
  } else if (createError) {
    // If already registered, find user and update password and link org
    let existing: any = null
    for (let page = 1; page <= 10; page++) {
      const { data: listData, error: listErr } = await adminClient.auth.admin.listUsers({
        page,
        perPage: 1000,
      })
      if (listErr) break
      const users = listData?.users || []
      existing = users.find((u) => u.email?.toLowerCase() === invite.email.toLowerCase()) || null
      if (existing || users.length < 1000) break
    }
    if (existing) {
      userId = existing.id
      await adminClient.auth.admin.updateUserById(existing.id, {
        password,
        email_confirm: true,
        user_metadata: {
          ...(existing.user_metadata || {}),
          full_name: fullName,
          organisation_id: orgId,
          organisation_name: orgName,
          role: assignedRole,
          department: inviteDepartment,
          ...(invitePosition ? { position: invitePosition } : {}),
        },
      })
    }
  }

  if (!userId) {
    return new Response(
      JSON.stringify({ error: createError?.message || 'Failed to initialize account credentials.' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }

  const profilePayloadB: Record<string, any> = {
    id: userId,
    organisation_id: orgId,
    full_name: fullName,
    department: inviteDepartment,
    role: assignedRole,
  }
  if (invitePosition) profilePayloadB.position = invitePosition
  const { error: profErrB } = await adminClient
    .from('profiles')
    .upsert(profilePayloadB, { onConflict: 'id' })
  if (profErrB && /position|role/i.test(profErrB.message || '')) {
    delete profilePayloadB.position
    delete profilePayloadB.role
    await adminClient.from('profiles').upsert(profilePayloadB, { onConflict: 'id' })
  }

  const { error: rErrB } = await adminClient.from('user_roles').upsert(
    {
      user_id: userId,
      organisation_id: orgId,
      role: assignedRole,
    },
    { onConflict: 'user_id,organisation_id' }
  )
  if (
    rErrB &&
    /invalid input value for enum app_role/i.test(rErrB.message || '') &&
    (assignedRole === 'hr' || assignedRole === 'accountant')
  ) {
    await adminClient.from('user_roles').upsert(
      {
        user_id: userId,
        organisation_id: orgId,
        role: 'technician',
      },
      { onConflict: 'user_id,organisation_id' }
    )
  }

  await adminClient.from('org_invites').update({
    status: 'accepted',
    accepted_at: new Date().toISOString(),
    accepted_by: userId,
    accepted_by_name: fullName,
  }).eq('id', invite.id)

  return new Response(
    JSON.stringify({
      success: true,
      email: invite.email,
      organisation_id: orgId,
      organisation_name: orgName,
      role: assignedRole,
      department: invite.department,
    }),
    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  )
} catch (err: any) {
  console.error('accept-invite edge function error:', err)
  return new Response(
    JSON.stringify({ error: err.message || 'Internal server error while accepting invite.' }),
    { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  )
}
})
