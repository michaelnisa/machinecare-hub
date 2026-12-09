import { createClient } from 'npm:@supabase/supabase-js@2'
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

function sanitizeAppOrigin(rawOrigin?: unknown): string {
  const fallback = 'https://www.machinecare.co.tz'
  if (typeof rawOrigin !== 'string' || !rawOrigin.trim()) return fallback
  try {
    const parsed = new URL(rawOrigin.trim())
    const host = parsed.hostname.toLowerCase()
    const isAllowed =
      host === 'machinecare.co.tz' ||
      host.endsWith('.machinecare.co.tz') ||
      host === 'machinecarehub.com' ||
      host.endsWith('.machinecarehub.com') ||
      host.endsWith('.vercel.app') ||
      host === 'localhost' ||
      host === '127.0.0.1'
    if (!isAllowed || (parsed.protocol !== 'https:' && host !== 'localhost' && host !== '127.0.0.1')) {
      return fallback
    }
    return parsed.origin
  } catch {
    return fallback
  }
}

async function isPlatformAdminUser(adminClient: any, userId: string): Promise<boolean> {
  const { data } = await adminClient
    .from('platform_admins')
    .select('user_id')
    .eq('user_id', userId)
    .maybeSingle()
  return Boolean(data)
}

async function belongsToOtherOrganisation(adminClient: any, targetUserId: string, callerOrgId: string): Promise<boolean> {
  const [{ data: otherProf }, { data: otherRole }] = await Promise.all([
    adminClient
      .from('profiles')
      .select('organisation_id')
      .eq('id', targetUserId)
      .not('organisation_id', 'is', null)
      .neq('organisation_id', callerOrgId)
      .limit(1),
    adminClient
      .from('user_roles')
      .select('organisation_id')
      .eq('user_id', targetUserId)
      .neq('organisation_id', callerOrgId)
      .limit(1),
  ])
  return Boolean((otherProf && otherProf.length > 0) || (otherRole && otherRole.length > 0))
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) {
    return new Response(
      JSON.stringify({ error: 'Missing Authorization header' }),
      { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }

  try {
    // 1. Authenticate caller
    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    })
    const { data: { user }, error: authError } = await userClient.auth.getUser()
    if (authError || !user) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const adminClient = createClient(SUPABASE_URL, SERVICE_KEY)

    // 2. Verify caller has organization permissions
    const { data: profile, error: profileError } = await adminClient
      .from('profiles')
      .select('id, organisation_id')
      .eq('id', user.id)
      .single()

    if (profileError || !profile?.organisation_id) {
      return new Response(
        JSON.stringify({ error: 'No organisation found for caller' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const body = await req.json()
    const defaultDeptForRole = (r: string) => {
      if (r === 'hr') return 'Human Resources & Administration'
      if (r === 'accountant') return 'Finance & Accounts'
      if (r === 'engineer' || r === 'technician') return 'Workshop & Maintenance'
      if (r === 'viewer') return 'Fleet Operations & Dispatch'
      return null
    }

    // Optional action: Update an existing team member's role & department atomically
    if (body.action === 'update_member_access') {
      const targetUserId = body.user_id ? String(body.user_id).trim() : ''
      const requestedRole = String(body.effective_role || body.role || 'technician')
      let dbRole = String(body.role || 'technician')
      const targetDept = body.department || defaultDeptForRole(requestedRole) || 'Operations'
      const targetPosition = body.position !== undefined ? String(body.position || '').trim() : undefined

      if (!targetUserId) {
        return new Response(
          JSON.stringify({ error: 'user_id is required to update member access' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      // Verify caller has manager/owner privileges in this organisation
      const { data: callerRoles } = await adminClient
        .from('user_roles')
        .select('role')
        .eq('user_id', user.id)
        .eq('organisation_id', profile.organisation_id)

      const callerIsOwner = (callerRoles || []).some((r) => r.role === 'owner')
      const isAuthorized = callerIsOwner || (callerRoles || []).some((r) => r.role === 'manager')
      if (!isAuthorized) {
        return new Response(
          JSON.stringify({ error: 'Only organisation owners or managers can update member access.' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      // SECURITY: Verify target belongs to caller's organisation and is not a platform admin
      if (await isPlatformAdminUser(adminClient, targetUserId)) {
        return new Response(
          JSON.stringify({ error: 'Cannot modify a platform administrator account.' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const [{ data: targetProf }, { data: targetOrgRoles }] = await Promise.all([
        adminClient.from('profiles').select('id').eq('id', targetUserId).eq('organisation_id', profile.organisation_id).maybeSingle(),
        adminClient.from('user_roles').select('role').eq('user_id', targetUserId).eq('organisation_id', profile.organisation_id),
      ])
      if (!targetProf && (!targetOrgRoles || targetOrgRoles.length === 0)) {
        return new Response(
          JSON.stringify({ error: 'Target user does not belong to your organisation.' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const targetIsOwner = (targetOrgRoles || []).some((r) => r.role === 'owner')
      if ((targetIsOwner || requestedRole === 'owner' || dbRole === 'owner') && !callerIsOwner) {
        return new Response(
          JSON.stringify({ error: 'Only an organisation owner can assign or modify owner privileges.' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const { data: orgInfo } = await adminClient
        .from('organisations')
        .select('name')
        .eq('id', profile.organisation_id)
        .maybeSingle()

      // 1. Update profiles.department, profiles.role & optional profiles.position
      const profileUpdate: Record<string, any> = { department: targetDept, role: requestedRole }
      if (targetPosition !== undefined) {
        profileUpdate.position = targetPosition || null
      }
      const { error: profUpdateErr } = await adminClient
        .from('profiles')
        .update(profileUpdate)
        .eq('id', targetUserId)
        .eq('organisation_id', profile.organisation_id)

      if (profUpdateErr && /position|role/i.test(profUpdateErr.message || '')) {
        await adminClient
          .from('profiles')
          .update({ department: targetDept })
          .eq('id', targetUserId)
          .eq('organisation_id', profile.organisation_id)
      }

      // 2. Update user_roles (with DB enum fallback if 'hr'/'accountant' migration is pending)
      const { error: rErr } = await adminClient.from('user_roles').upsert(
        {
          user_id: targetUserId,
          organisation_id: profile.organisation_id,
          role: dbRole,
        },
        { onConflict: 'user_id,organisation_id' }
      )
      if (
        rErr &&
        /invalid input value for enum app_role/i.test(rErr.message || '') &&
        (dbRole === 'hr' || dbRole === 'accountant')
      ) {
        dbRole = 'technician'
        await adminClient.from('user_roles').upsert(
          {
            user_id: targetUserId,
            organisation_id: profile.organisation_id,
            role: dbRole,
          },
          { onConflict: 'user_id,organisation_id' }
        )
      }

      // 3. Update auth user metadata so future sessions carry authoritative role, department & position
      const { data: targetAuthData } = await adminClient.auth.admin.getUserById(targetUserId)
      const targetUser = targetAuthData?.user
      if (targetUser) {
        await adminClient.auth.admin.updateUserById(targetUserId, {
          user_metadata: {
            ...(targetUser.user_metadata || {}),
            organisation_id: profile.organisation_id,
            organisation_name: orgInfo?.name || targetUser.user_metadata?.organisation_name || 'Your Organisation',
            role: requestedRole,
            department: targetDept,
            ...(targetPosition !== undefined ? { position: targetPosition || null } : {}),
          },
        })

        // 4. Sync any matching org_invites rows for this member
        if (targetUser.email) {
          const invitePatch: Record<string, any> = { role: dbRole, department: targetDept }
          if (targetPosition !== undefined) invitePatch.position = targetPosition || null
          const { error: invSyncErr } = await adminClient
            .from('org_invites')
            .update(invitePatch)
            .eq('organisation_id', profile.organisation_id)
            .ilike('email', targetUser.email.trim().toLowerCase())

          if (invSyncErr && targetPosition !== undefined && /position/i.test(invSyncErr.message || '')) {
            await adminClient
              .from('org_invites')
              .update({ role: dbRole, department: targetDept })
              .eq('organisation_id', profile.organisation_id)
              .ilike('email', targetUser.email.trim().toLowerCase())
          }
        }
      }

      const acceptedPatch: Record<string, any> = { role: dbRole, department: targetDept }
      if (targetPosition !== undefined) acceptedPatch.position = targetPosition || null
      const { error: accSyncErr } = await adminClient
        .from('org_invites')
        .update(acceptedPatch)
        .eq('organisation_id', profile.organisation_id)
        .eq('accepted_by', targetUserId)

      if (accSyncErr && targetPosition !== undefined && /position/i.test(accSyncErr.message || '')) {
        await adminClient
          .from('org_invites')
          .update({ role: dbRole, department: targetDept })
          .eq('organisation_id', profile.organisation_id)
          .eq('accepted_by', targetUserId)
      }

      return new Response(
        JSON.stringify({
          success: true,
          user_id: targetUserId,
          role: requestedRole,
          department: targetDept,
          position: targetPosition ?? null,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Optional action: Link an existing auth user by email into caller's organisation
    if (body.action === 'link_member_by_email') {
      const targetEmail = String(body.email || '').trim().toLowerCase()
      const requestedRole = String(body.effective_role || body.role || 'viewer')
      let dbRole = String(body.role || 'viewer')
      const targetDept = body.department || defaultDeptForRole(requestedRole) || 'Operations'
      const targetPosition = body.position ? String(body.position).trim() : null
      const targetFullName = body.full_name || body.fullName || null

      if (!targetEmail || !targetEmail.includes('@')) {
        return new Response(
          JSON.stringify({ error: 'Valid email is required to link member.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const { data: callerRoles } = await adminClient
        .from('user_roles')
        .select('role')
        .eq('user_id', user.id)
        .eq('organisation_id', profile.organisation_id)

      const isAuthorized = (callerRoles || []).some((r) => r.role === 'owner' || r.role === 'manager')
      if (!isAuthorized) {
        return new Response(
          JSON.stringify({ error: 'Only owners or managers can link members.' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      let foundUser: any = null
      for (let page = 1; page <= 10; page++) {
        const { data: listData, error: listErr } = await adminClient.auth.admin.listUsers({
          page,
          perPage: 1000,
        })
        if (listErr) break
        const users = listData?.users || []
        const match = users.find((u) => u.email?.toLowerCase() === targetEmail)
        if (match) {
          foundUser = match
          break
        }
        if (users.length < 1000) break
      }

      if (!foundUser) {
        return new Response(
          JSON.stringify({ error: `No registered account found for ${targetEmail}` }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      // SECURITY: Prevent cross-tenant account hijacking
      const callerIsOwnerLink = (callerRoles || []).some((r) => r.role === 'owner')
      if ((requestedRole === 'owner' || dbRole === 'owner') && !callerIsOwnerLink) {
        return new Response(
          JSON.stringify({ error: 'Only an organisation owner can assign owner privileges.' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }
      if (await isPlatformAdminUser(adminClient, foundUser.id)) {
        return new Response(
          JSON.stringify({ error: 'Cannot link or reassign a platform administrator account.' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }
      if (await belongsToOtherOrganisation(adminClient, foundUser.id, profile.organisation_id)) {
        return new Response(
          JSON.stringify({
            error: 'This user already belongs to another organisation. Send them an invite link so they can sign in and accept voluntarily.',
          }),
          { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const { data: orgInfo } = await adminClient
        .from('organisations')
        .select('name')
        .eq('id', profile.organisation_id)
        .maybeSingle()

      const effectiveName = targetFullName || foundUser.user_metadata?.full_name || targetEmail.split('@')[0]

      const profileRow: Record<string, any> = {
        id: foundUser.id,
        organisation_id: profile.organisation_id,
        full_name: effectiveName,
        department: targetDept,
        role: requestedRole,
      }
      if (targetPosition) profileRow.position = targetPosition

      const { error: upsertProfErr } = await adminClient
        .from('profiles')
        .upsert(profileRow, { onConflict: 'id' })
      if (upsertProfErr && /position|role/i.test(upsertProfErr.message || '')) {
        delete profileRow.position
        delete profileRow.role
        await adminClient.from('profiles').upsert(profileRow, { onConflict: 'id' })
      }

      const { error: rErr } = await adminClient.from('user_roles').upsert(
        { user_id: foundUser.id, organisation_id: profile.organisation_id, role: dbRole },
        { onConflict: 'user_id,organisation_id' }
      )
      if (
        rErr &&
        /invalid input value for enum app_role/i.test(rErr.message || '') &&
        (dbRole === 'hr' || dbRole === 'accountant')
      ) {
        dbRole = 'technician'
        await adminClient.from('user_roles').upsert(
          { user_id: foundUser.id, organisation_id: profile.organisation_id, role: dbRole },
          { onConflict: 'user_id,organisation_id' }
        )
      }

      await adminClient.auth.admin.updateUserById(foundUser.id, {
        user_metadata: {
          ...(foundUser.user_metadata || {}),
          organisation_id: profile.organisation_id,
          organisation_name: orgInfo?.name || 'Your Organisation',
          full_name: effectiveName,
          role: requestedRole,
          department: targetDept,
          ...(targetPosition ? { position: targetPosition } : {}),
        },
      })

      await adminClient
        .from('org_invites')
        .update({
          status: 'accepted',
          accepted_at: new Date().toISOString(),
          accepted_by: foundUser.id,
          accepted_by_name: effectiveName,
          role: dbRole,
          department: targetDept,
        })
        .eq('organisation_id', profile.organisation_id)
        .ilike('email', targetEmail)

      return new Response(
        JSON.stringify({
          success: true,
          user_id: foundUser.id,
          email: targetEmail,
          role: requestedRole,
          department: targetDept,
          position: targetPosition,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Optional action: Remove a single team member and delete their account if not in other orgs
    if (body.action === 'delete_member') {
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      const rawUserId = body.user_id ? String(body.user_id).trim() : ''
      let targetUserId = uuidPattern.test(rawUserId) ? rawUserId : ''
      let targetEmail: string | null = body.email ? String(body.email).trim().toLowerCase() : null

      if (!targetUserId && !targetEmail) {
        return new Response(
          JSON.stringify({ error: 'user_id or email is required to remove member' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const { data: callerRoles } = await adminClient
        .from('user_roles')
        .select('role')
        .eq('user_id', user.id)
        .eq('organisation_id', profile.organisation_id)

      const callerIsOwner = (callerRoles || []).some((r) => r.role === 'owner')
      const callerIsManager = callerIsOwner || (callerRoles || []).some((r) => r.role === 'manager')
      if (!callerIsManager) {
        return new Response(
          JSON.stringify({ error: 'Only organisation owners or managers can delete team members.' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      if (!targetUserId && targetEmail) {
        for (let page = 1; page <= 10; page++) {
          const { data: listData, error: listErr } = await adminClient.auth.admin.listUsers({
            page,
            perPage: 1000,
          })
          if (listErr) break
          const users = listData?.users || []
          const match = users.find((u) => u.email?.toLowerCase() === targetEmail)
          if (match) {
            targetUserId = match.id
            break
          }
          if (users.length < 1000) break
        }
      }

      if (targetUserId && targetUserId === user.id) {
        return new Response(
          JSON.stringify({ error: 'You cannot delete your own active account.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      if (targetUserId) {
        const { data: targetRoles } = await adminClient
          .from('user_roles')
          .select('role')
          .eq('user_id', targetUserId)
          .eq('organisation_id', profile.organisation_id)

        if ((targetRoles || []).some((r) => r.role === 'owner') && !callerIsOwner) {
          return new Response(
            JSON.stringify({ error: 'Only an owner can remove an organisation owner.' }),
            { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          )
        }

        if (!targetEmail) {
          try {
            const { data: authData } = await adminClient.auth.admin.getUserById(targetUserId)
            targetEmail = authData?.user?.email?.toLowerCase() || null
          } catch (_) {}
        }
      }

      // Check membership in caller's org before allowing auth.users deletion
      let belongedToOrg = false
      if (targetUserId) {
        const [{ data: pRow }, { data: rRow }, { data: iRow }] = await Promise.all([
          adminClient.from('profiles').select('id').eq('id', targetUserId).eq('organisation_id', profile.organisation_id).maybeSingle(),
          adminClient.from('user_roles').select('id').eq('user_id', targetUserId).eq('organisation_id', profile.organisation_id).maybeSingle(),
          adminClient.from('org_invites').select('id').eq('organisation_id', profile.organisation_id).eq('accepted_by', targetUserId).limit(1),
        ])
        belongedToOrg = Boolean(pRow || rRow || (iRow && iRow.length > 0))
      }
      if (!belongedToOrg && targetEmail) {
        const { data: iEmailRow } = await adminClient
          .from('org_invites')
          .select('id')
          .eq('organisation_id', profile.organisation_id)
          .ilike('email', targetEmail)
          .limit(1)
        belongedToOrg = Boolean(iEmailRow && iEmailRow.length > 0)
      }

      if (targetUserId) {
        await adminClient
          .from('org_invites')
          .delete()
          .eq('organisation_id', profile.organisation_id)
          .eq('accepted_by', targetUserId)
      }

      if (targetEmail) {
        await adminClient
          .from('org_invites')
          .delete()
          .eq('organisation_id', profile.organisation_id)
          .ilike('email', targetEmail)
      }

      if (targetUserId) {
        await adminClient
          .from('user_roles')
          .delete()
          .eq('user_id', targetUserId)
          .eq('organisation_id', profile.organisation_id)

        await adminClient
          .from('profiles')
          .delete()
          .eq('id', targetUserId)
          .eq('organisation_id', profile.organisation_id)

        const [{ data: otherOrgRoles }, { data: otherOrgProfiles }] = await Promise.all([
          adminClient.from('user_roles').select('id').eq('user_id', targetUserId).limit(1),
          adminClient.from('profiles').select('id').eq('id', targetUserId).limit(1),
        ])

        if (
          belongedToOrg &&
          (!otherOrgRoles || otherOrgRoles.length === 0) &&
          (!otherOrgProfiles || otherOrgProfiles.length === 0)
        ) {
          try {
            await adminClient.auth.admin.deleteUser(targetUserId)
          } catch (delErr) {
            console.warn('deleteUser notice:', delErr)
          }
        }
      }

      return new Response(
        JSON.stringify({
          success: true,
          deleted_user_id: targetUserId || null,
          deleted_email: targetEmail,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Optional action: Delete all invited/non-owner members and their invites + auth accounts
    if (body.action === 'delete_all_invited_members') {
      const { data: callerRoles } = await adminClient
        .from('user_roles')
        .select('role')
        .eq('user_id', user.id)
        .eq('organisation_id', profile.organisation_id)

      const isAuthorized = (callerRoles || []).some((r) => r.role === 'owner' || r.role === 'manager')
      if (!isAuthorized) {
        return new Response(
          JSON.stringify({ error: 'Only organisation owners or managers can delete invited members.' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const [{ data: orgRoles }, { data: orgProfiles }, { data: allOrgInvites }] = await Promise.all([
        adminClient.from('user_roles').select('user_id, role').eq('organisation_id', profile.organisation_id),
        adminClient.from('profiles').select('id').eq('organisation_id', profile.organisation_id),
        adminClient.from('org_invites').select('id, email, accepted_by').eq('organisation_id', profile.organisation_id),
      ])

      const ownerIds = new Set<string>(
        (orgRoles || []).filter((r) => r.role === 'owner').map((r) => r.user_id)
      )
      ownerIds.add(user.id)

      const memberIdsToDelete = Array.from(
        new Set<string>([
          ...(orgRoles || []).map((r) => r.user_id),
          ...(orgProfiles || []).map((p) => p.id),
          ...(allOrgInvites || []).map((i: any) => i.accepted_by).filter(Boolean),
        ])
      ).filter((id) => !ownerIds.has(id))

      // Delete all invites in this organisation
      await adminClient.from('org_invites').delete().eq('organisation_id', profile.organisation_id)

      let deletedMembersCount = 0
      const deletedEmails: string[] = []

      for (const memberId of memberIdsToDelete) {
        try {
          const { data: authData } = await adminClient.auth.admin.getUserById(memberId)
          if (authData?.user?.email) deletedEmails.push(authData.user.email.toLowerCase())
        } catch (_) {}

        await adminClient
          .from('user_roles')
          .delete()
          .eq('user_id', memberId)
          .eq('organisation_id', profile.organisation_id)

        await adminClient
          .from('profiles')
          .delete()
          .eq('id', memberId)
          .eq('organisation_id', profile.organisation_id)

        const [{ data: remainingRoles }, { data: remainingProfiles }] = await Promise.all([
          adminClient.from('user_roles').select('id').eq('user_id', memberId).limit(1),
          adminClient.from('profiles').select('id').eq('id', memberId).limit(1),
        ])

        if (
          (!remainingRoles || remainingRoles.length === 0) &&
          (!remainingProfiles || remainingProfiles.length === 0)
        ) {
          try {
            await adminClient.auth.admin.deleteUser(memberId)
          } catch (delErr) {
            console.warn('Bulk deleteUser notice:', delErr)
          }
        }
        deletedMembersCount++
      }

      return new Response(
        JSON.stringify({
          success: true,
          deleted_members: deletedMembersCount,
          deleted_invites: (allOrgInvites || []).length,
          deleted_emails: deletedEmails,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Verify caller has manager/owner privileges before creating invites or direct accounts
    const { data: inviteCallerRoles } = await adminClient
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .eq('organisation_id', profile.organisation_id)

    const callerIsOwnerInvite = (inviteCallerRoles || []).some((r) => r.role === 'owner')
    const canCreateInvites = callerIsOwnerInvite || (inviteCallerRoles || []).some((r) => r.role === 'manager')
    if (!canCreateInvites) {
      return new Response(
        JSON.stringify({ error: 'Only organisation owners or managers can invite team members.' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const rawEmail = body.email
    const requestedRole = body.effective_role || body.role || 'technician'
    let dbRole = body.role || 'technician'
    if ((requestedRole === 'owner' || dbRole === 'owner') && !callerIsOwnerInvite) {
      return new Response(
        JSON.stringify({ error: 'Only an organisation owner can invite another owner.' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }
    const department = body.department || defaultDeptForRole(requestedRole) || null
    const position = body.position ? String(body.position).trim() : null
    const safetyRole = body.safety_role || body.safetyRole || (department === 'safety' ? 'officer' : null)
    const fullName = body.full_name || body.fullName || ''
    const appOrigin = sanitizeAppOrigin(body.origin)

    if (!rawEmail || typeof rawEmail !== 'string' || !rawEmail.includes('@')) {
      return new Response(
        JSON.stringify({ error: 'Valid email address required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const normalizedEmail = rawEmail.trim().toLowerCase()

    // 3. Fetch organisation name for metadata
    const { data: org } = await adminClient
      .from('organisations')
      .select('name')
      .eq('id', profile.organisation_id)
      .single()
    const orgName = org?.name || 'your organisation'

    // 4. Generate unique invite token & self-describing invite URL
    const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '').slice(0, 8)
    const linkParams = new URLSearchParams()
    if (requestedRole) linkParams.set('r', String(requestedRole))
    if (department) linkParams.set('d', String(department))
    if (position) linkParams.set('p', String(position))
    const qs = linkParams.toString()
    const inviteLink = `${appOrigin.replace(/\/+$/, '')}/accept-invite/${token}${qs ? `?${qs}` : ''}`

    // 5. Upsert into org_invites table
    // Delete any previous pending invite for this email in this org
    await adminClient
      .from('org_invites')
      .delete()
      .eq('organisation_id', profile.organisation_id)
      .eq('email', normalizedEmail)

    const invitePayload: Record<string, any> = {
      organisation_id: profile.organisation_id,
      email: normalizedEmail,
      role: dbRole,
      department,
      safety_role: safetyRole,
      invited_by: profile.id,
      token,
    }
    if (position) invitePayload.position = position

    let { error: insertError } = await adminClient
      .from('org_invites')
      .insert(invitePayload)

    if (insertError && position && /position/i.test(insertError.message || '')) {
      delete invitePayload.position
      const retryPos = await adminClient.from('org_invites').insert(invitePayload)
      insertError = retryPos.error
    }

    if (
      insertError &&
      /invalid input value for enum app_role/i.test(insertError.message || '') &&
      (dbRole === 'hr' || dbRole === 'accountant')
    ) {
      dbRole = 'technician'
      invitePayload.role = dbRole
      const retryInsert = await adminClient
        .from('org_invites')
        .insert(invitePayload)
      insertError = retryInsert.error
    }

    if (insertError) {
      console.error('Failed to create org_invites record:', insertError)
      return new Response(
        JSON.stringify({ error: insertError.message }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // 6. Direct User Creation (Option A: Simple Initial Password by Admin)
    const directCreate = Boolean(body.direct_create || body.directCreate || body.password)
    const initialPassword = body.password ? String(body.password).trim() : ''

    if (directCreate) {
      if (initialPassword.length < 6) {
        return new Response(
          JSON.stringify({ error: 'Initial password must be at least 6 characters.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const findExistingAuthUserByEmail = async (targetEmail: string) => {
        for (let page = 1; page <= 10; page++) {
          const { data: listData, error: listErr } = await adminClient.auth.admin.listUsers({
            page,
            perPage: 1000,
          })
          if (listErr) break
          const users = listData?.users || []
          const match = users.find((u) => u.email?.toLowerCase() === targetEmail)
          if (match) return match
          if (users.length < 1000) break
        }
        return null
      }

      let userId: string | null = null

      // Try creating user directly with auto-confirmed email and initial password
      const { data: createData, error: createError } = await adminClient.auth.admin.createUser({
        email: normalizedEmail,
        password: initialPassword,
        email_confirm: true,
        user_metadata: {
          full_name: fullName || normalizedEmail.split('@')[0],
          organisation_id: profile.organisation_id,
          organisation_name: orgName,
          role: requestedRole,
          department,
          ...(position ? { position } : {}),
          must_change_password: true,
        },
      })

      if (!createError && createData?.user) {
        userId = createData.user.id
      } else if (createError) {
        console.warn('createUser notice:', createError.message)
        // Only treat as existing account if the user actually exists in Auth; otherwise surface password/validation errors
        const existingUser = await findExistingAuthUserByEmail(normalizedEmail)
        if (!existingUser) {
          return new Response(
            JSON.stringify({
              error: createError.message || 'Could not create user account with that initial password.',
            }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          )
        }

        // SECURITY: Never overwrite the password or org of a platform admin or a member of another organisation
        if (await isPlatformAdminUser(adminClient, existingUser.id)) {
          return new Response(
            JSON.stringify({ error: 'Cannot overwrite credentials for a platform administrator account.' }),
            { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          )
        }
        if (await belongsToOtherOrganisation(adminClient, existingUser.id, profile.organisation_id)) {
          return new Response(
            JSON.stringify({
              error: 'This email already belongs to an active account in another organisation. Send an Invite Link instead so they can sign in with their own password.',
            }),
            { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          )
        }

        // Even within the same org, never allow a non-owner manager to reset an owner's password
        const { data: existingOrgRoles } = await adminClient
          .from('user_roles')
          .select('role')
          .eq('user_id', existingUser.id)
          .eq('organisation_id', profile.organisation_id)
        if ((existingOrgRoles || []).some((r) => r.role === 'owner') && !callerIsOwnerInvite) {
          return new Response(
            JSON.stringify({ error: 'Only an organisation owner can reset an owner account password.' }),
            { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          )
        }

        const { error: updateErr } = await adminClient.auth.admin.updateUserById(existingUser.id, {
          password: initialPassword,
          email_confirm: true,
          user_metadata: {
            ...(existingUser.user_metadata || {}),
            full_name: fullName || existingUser.user_metadata?.full_name || normalizedEmail.split('@')[0],
            organisation_id: profile.organisation_id,
            organisation_name: orgName,
            role: requestedRole,
            department,
            ...(position ? { position } : {}),
            must_change_password: true,
          },
        })

        if (updateErr) {
          return new Response(
            JSON.stringify({
              error: updateErr.message || 'Password was rejected when updating this account.',
            }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          )
        }

        userId = existingUser.id
      }

      if (!userId) {
        return new Response(
          JSON.stringify({ error: 'Failed to provision user account with initial password.' }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      // Link profile (with fallback if position/role column isn't added yet)
      const profPayload: Record<string, any> = {
        id: userId,
        organisation_id: profile.organisation_id,
        full_name: fullName || normalizedEmail.split('@')[0],
        department: department || null,
        role: requestedRole,
      }
      if (position) profPayload.position = position
      const { error: profErr } = await adminClient.from('profiles').upsert(profPayload, { onConflict: 'id' })
      if (profErr && /position|role/i.test(profErr.message || '')) {
        delete profPayload.position
        delete profPayload.role
        await adminClient.from('profiles').upsert(profPayload, { onConflict: 'id' })
      }

      // Link role (with fallback if DB enum hasn't added hr/accountant yet)
      const { error: roleUpsertErr } = await adminClient.from('user_roles').upsert(
        {
          user_id: userId,
          organisation_id: profile.organisation_id,
          role: dbRole,
        },
        { onConflict: 'user_id,organisation_id' }
      )
      if (
        roleUpsertErr &&
        /invalid input value for enum app_role/i.test(roleUpsertErr.message || '') &&
        (dbRole === 'hr' || dbRole === 'accountant')
      ) {
        await adminClient.from('user_roles').upsert(
          {
            user_id: userId,
            organisation_id: profile.organisation_id,
            role: 'technician',
          },
          { onConflict: 'user_id,organisation_id' }
        )
      }

      // Mark org_invites as accepted
      await adminClient
        .from('org_invites')
        .update({
          status: 'accepted',
          accepted_at: new Date().toISOString(),
          accepted_by: userId,
          accepted_by_name: fullName || normalizedEmail,
        })
        .eq('token', token)

      return new Response(
        JSON.stringify({
          success: true,
          directCreated: true,
          email: normalizedEmail,
          password: initialPassword,
          role: requestedRole,
          department,
          position,
          fullName: fullName || normalizedEmail.split('@')[0],
          token,
          inviteLink,
          organisationName: orgName,
          message: `Account created for ${normalizedEmail} with initial password.`,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // 7. Standard automated email via Supabase Auth Admin invite
    let emailSent = false
    let alreadyRegistered = false
    let warningMsg: string | null = null

    try {
      const { data: inviteData, error: inviteError } = await adminClient.auth.admin.inviteUserByEmail(
        normalizedEmail,
        {
          redirectTo: inviteLink,
          data: {
            organisation_id: profile.organisation_id,
            role: requestedRole,
            department,
            ...(position ? { position } : {}),
            safety_role: safetyRole,
            invited_by: profile.id,
            invite_token: token,
            organisation_name: orgName,
            full_name: fullName,
          },
        }
      )

      if (inviteError) {
        console.warn('Supabase auth.admin.inviteUserByEmail notice:', inviteError.message)
        if (inviteError.message.toLowerCase().includes('already registered') || inviteError.status === 422) {
          alreadyRegistered = true
          warningMsg = 'This user already has a Supabase account. The invite link has been created so they can join your organisation.'
        } else {
          warningMsg = inviteError.message
        }
      } else {
        emailSent = true
      }
    } catch (inviteErr: any) {
      console.warn('inviteUserByEmail exception:', inviteErr.message)
      warningMsg = inviteErr.message
    }

    return new Response(
      JSON.stringify({
        success: true,
        emailSent,
        alreadyRegistered,
        token,
        inviteLink,
        email: normalizedEmail,
        role: requestedRole,
        organisationName: orgName,
        warning: warningMsg,
        message: emailSent
          ? `Automated invitation email sent to ${normalizedEmail}!`
          : `Invite link created! ${warningMsg ? `(${warningMsg})` : ''}`,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (err: any) {
    console.error('invite-team-member handler error:', err)
    return new Response(
      JSON.stringify({ error: err.message || 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
