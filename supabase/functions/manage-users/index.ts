// Supabase Edge Function: manage-users
// Memungkinkan ADMINISTRATOR menambah user baru, mengubah role/cabang, mengaktifkan/menonaktifkan akun, atau reset password
// tanpa harus membuka dashboard Supabase.
//
// Deploy: supabase functions deploy manage-users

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

    // 1. Verifikasi caller menggunakan JWT user yang sedang login
    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: callerAuth, error: callerErr } = await callerClient.auth.getUser();
    if (callerErr || !callerAuth.user) {
      return jsonResponse(401, { error: 'Sesi tidak valid atau sudah kedaluwarsa.' });
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    // 2. Pastikan caller berstatus ADMINISTRATOR aktif di public.profiles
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
      const email = rawEmail || `${username}@eternal.internal`;
      const password = String(payload.password ?? '');
      const role = String(payload.role ?? '').toUpperCase();
      const branchId = payload.branch_id ? String(payload.branch_id) : null;

      if (!nama || !username || password.length < 6) {
        return jsonResponse(400, { error: 'Nama, username, dan password (minimal 6 karakter) wajib diisi.' });
      }
      if (!['ADMINISTRATOR', 'CRM', 'SALES'].includes(role)) {
        return jsonResponse(400, { error: 'Role harus ADMINISTRATOR, CRM, atau SALES.' });
      }

      const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        app_metadata: { role },
      });

      if (createErr || !created.user) {
        return jsonResponse(400, { error: createErr?.message ?? 'Gagal membuat akun auth.' });
      }

      const { error: insertErr } = await adminClient.from('profiles').insert({
        id: created.user.id,
        nama,
        username,
        email,
        role,
        branch_id: branchId,
        is_active: true,
      });

      if (insertErr) {
        await adminClient.auth.admin.deleteUser(created.user.id);
        return jsonResponse(400, { error: insertErr.message });
      }

      return jsonResponse(200, { success: true, id: created.user.id, email });
    }

    if (action === 'update_user') {
      const userId = String(payload.user_id ?? '');
      if (!userId) return jsonResponse(400, { error: 'user_id wajib diisi.' });

      const updates: Record<string, unknown> = {};
      if (payload.nama !== undefined) updates.nama = String(payload.nama).trim();
      if (payload.role !== undefined) {
        const role = String(payload.role).toUpperCase();
        if (!['ADMINISTRATOR', 'CRM', 'SALES'].includes(role)) {
          return jsonResponse(400, { error: 'Role tidak valid.' });
        }
        updates.role = role;
      }
      if (payload.branch_id !== undefined) updates.branch_id = payload.branch_id || null;
      if (payload.is_active !== undefined) updates.is_active = Boolean(payload.is_active);

      if (userId === callerProfile.id && updates.is_active === false) {
        return jsonResponse(400, { error: 'Anda tidak dapat menonaktifkan akun sendiri.' });
      }

      const { error: upErr } = await adminClient.from('profiles').update(updates).eq('id', userId);
      if (upErr) return jsonResponse(400, { error: upErr.message });

      if (payload.password && String(payload.password).length >= 6) {
        const { error: pwErr } = await adminClient.auth.admin.updateUserById(userId, {
          password: String(payload.password),
        });
        if (pwErr) return jsonResponse(400, { error: pwErr.message });
      }

      return jsonResponse(200, { success: true });
    }

    return jsonResponse(400, { error: 'Action tidak dikenal.' });
  } catch (err) {
    return jsonResponse(500, { error: err instanceof Error ? err.message : 'Internal server error' });
  }
});
