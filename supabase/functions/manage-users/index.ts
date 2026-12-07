// Supabase Edge Function: manage-users
// Memungkinkan ADMINISTRATOR menambah user baru (termasuk whitelist email untuk Login Google),
// mengubah role/cabang, mengaktifkan/menonaktifkan akun, atau reset password.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse(401, { error: 'Authorization header diperlukan.' });
    }

    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: callerAuth, error: callerErr } = await callerClient.auth.getUser();
    if (callerErr || !callerAuth.user) {
      return jsonResponse(401, { error: 'Sesi tidak valid atau sudah kedaluwarsa.' });
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const { data: callerProfile, error: profileErr } = await adminClient
      .from('profiles')
      .select('id, role, is_active')
      .eq('id', callerAuth.user.id)
      .single();

    if (profileErr || !callerProfile || !callerProfile.is_active || callerProfile.role !== 'ADMINISTRATOR') {
      return jsonResponse(403, { error: 'Hanya Administrator aktif yang dapat mengelola tim.' });
    }

    const payload = await req.json();
    const action = payload.action as string;

    if (action === 'create_user') {
      const nama = String(payload.nama ?? '').trim();
      const username = String(payload.username ?? '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
      const rawEmail = String(payload.email ?? '').trim().toLowerCase();
      const hasRealEmail = Boolean(rawEmail);
      const email = rawEmail || `${username}@eternal.internal`;
      const rawPassword = String(payload.password ?? '');
      const role = String(payload.role ?? '').toUpperCase();
      const branchId = payload.branch_id ? String(payload.branch_id) : null;

      if (!nama || !username) {
        return jsonResponse(400, { error: 'Nama dan username wajib diisi.' });
      }
      if (!hasRealEmail && rawPassword.length < 6) {
        return jsonResponse(400, {
          error: 'Password minimal 6 karakter wajib diisi jika email Google tidak diisi.',
        });
      }
      if (rawPassword && rawPassword.length < 6) {
        return jsonResponse(400, { error: 'Password minimal 6 karakter.' });
      }
      const role = String(payload.role ?? '').trim().toUpperCase();
      const { data: roleRow } = await adminClient
        .from('app_roles')
        .select('code')
        .eq('code', role)
        .maybeSingle();
      if (!roleRow) {
        return jsonResponse(400, { error: `Role "${role}" belum terdaftar di Role Akses.` });
      }

      const effectivePassword =
        rawPassword || `${crypto.randomUUID()}-${crypto.randomUUID()}`;

      let userId: string | null = null;
      let createdNewAuth = false;

      const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
        email,
        password: effectivePassword,
        email_confirm: true,
        app_metadata: { role },
      });

      if (!createErr && created.user) {
        userId = created.user.id;
        createdNewAuth = true;
      } else if (
        createErr &&
        createErr.message.toLowerCase().includes('already')
      ) {
        // Jika user sempat mencoba Login Google sebelum didaftarkan Admin, tautkan ke auth user yang ada
        const { data: listData, error: listErr } = await adminClient.auth.admin.listUsers({
          perPage: 1000,
        });
        if (listErr) return jsonResponse(400, { error: createErr.message });
        const matched = listData.users.find(
          (u) => (u.email ?? '').toLowerCase() === email
        );
        if (!matched) return jsonResponse(400, { error: createErr.message });
        userId = matched.id;

        if (rawPassword) {
          await adminClient.auth.admin.updateUserById(userId, {
            password: rawPassword,
            email_confirm: true,
          });
        }
      } else {
        return jsonResponse(400, { error: createErr?.message ?? 'Gagal membuat akun auth.' });
      }

      const { error: insertErr } = await adminClient.from('profiles').insert({
        id: userId,
        nama,
        username,
        email,
        role,
        branch_id: branchId,
        is_active: true,
      });

      if (insertErr) {
        if (createdNewAuth && userId) {
          await adminClient.auth.admin.deleteUser(userId);
        }
        return jsonResponse(400, { error: insertErr.message });
      }

      return jsonResponse(200, { success: true, id: userId, email });
    }

    if (action === 'update_user') {
      const userId = String(payload.user_id ?? '');
      if (!userId) return jsonResponse(400, { error: 'user_id wajib diisi.' });

      const { data: existingProfile, error: existingErr } = await adminClient
        .from('profiles')
        .select('id, username, email, role')
        .eq('id', userId)
        .single();

      if (existingErr || !existingProfile) {
        return jsonResponse(404, { error: 'Profil anggota tidak ditemukan.' });
      }

      const updates: Record<string, unknown> = {};
      if (payload.nama !== undefined) {
        const cleanNama = String(payload.nama).trim();
        if (!cleanNama) return jsonResponse(400, { error: 'Nama lengkap tidak boleh kosong.' });
        updates.nama = cleanNama;
      }

      const nextUsername =
        payload.username !== undefined
          ? String(payload.username).trim().toLowerCase().replace(/[^a-z0-9._-]/g, '')
          : existingProfile.username;

      if (payload.username !== undefined) {
        if (!nextUsername) return jsonResponse(400, { error: 'Username tidak valid.' });
        updates.username = nextUsername;
      }

      let nextAuthEmail: string | undefined;
      if (payload.email !== undefined) {
        const rawEmail = String(payload.email ?? '').trim().toLowerCase();
        if (rawEmail && !rawEmail.includes('@')) {
          return jsonResponse(400, { error: 'Format email tidak valid.' });
        }
        const resolvedEmail = rawEmail || `${nextUsername}@eternal.internal`;
        updates.email = resolvedEmail;
        if (resolvedEmail !== existingProfile.email) {
          nextAuthEmail = resolvedEmail;
        }
      } else if (
        payload.username !== undefined &&
        (existingProfile.email ?? '').endsWith('@eternal.internal')
      ) {
        const resolvedInternal = `${nextUsername}@eternal.internal`;
        if (resolvedInternal !== existingProfile.email) {
          updates.email = resolvedInternal;
          nextAuthEmail = resolvedInternal;
        }
      }

      if (payload.role !== undefined) {
        const role = String(payload.role).trim().toUpperCase();
        const { data: roleRow } = await adminClient
          .from('app_roles')
          .select('code')
          .eq('code', role)
          .maybeSingle();
        if (!roleRow) {
          return jsonResponse(400, { error: `Role "${role}" belum terdaftar di Role Akses.` });
        }
        if (userId === callerProfile.id && role !== 'ADMINISTRATOR') {
          return jsonResponse(400, { error: 'Anda tidak dapat menurunkan role akun sendiri.' });
        }
        updates.role = role;
      }

      if (payload.branch_id !== undefined) updates.branch_id = payload.branch_id || null;
      if (payload.is_active !== undefined) updates.is_active = Boolean(payload.is_active);

      if (userId === callerProfile.id && updates.is_active === false) {
        return jsonResponse(400, { error: 'Anda tidak dapat menonaktifkan akun sendiri.' });
      }

      const rawPassword = payload.password !== undefined ? String(payload.password) : '';
      if (rawPassword && rawPassword.length < 6) {
        return jsonResponse(400, { error: 'Password minimal 6 karakter.' });
      }

      const authPatch: {
        email?: string;
        email_confirm?: boolean;
        password?: string;
        app_metadata?: Record<string, unknown>;
      } = {};
      if (nextAuthEmail) {
        authPatch.email = nextAuthEmail;
        authPatch.email_confirm = true;
      }
      if (rawPassword) {
        authPatch.password = rawPassword;
      }
      if (updates.role) {
        authPatch.app_metadata = { role: updates.role };
      }

      if (Object.keys(updates).length > 0) {
        const { error: upErr } = await adminClient.from('profiles').update(updates).eq('id', userId);
        if (upErr) return jsonResponse(400, { error: upErr.message });
      }

      if (Object.keys(authPatch).length > 0) {
        const { error: authUpErr } = await adminClient.auth.admin.updateUserById(userId, authPatch);
        if (authUpErr) {
          // Roll back profile changes if auth sync fails so auth.users and profiles never drift
          if (Object.keys(updates).length > 0) {
            await adminClient
              .from('profiles')
              .update({
                username: existingProfile.username,
                email: existingProfile.email,
                role: existingProfile.role,
              })
              .eq('id', userId);
          }
          return jsonResponse(400, { error: authUpErr.message });
        }
      }

      return jsonResponse(200, { success: true });
    }

    return jsonResponse(400, { error: 'Action tidak dikenal.' });
  } catch (err) {
    return jsonResponse(500, { error: err instanceof Error ? err.message : 'Internal server error' });
  }
});
