// Supabase Edge Function: sync-accurate
// Menghubungkan Master Produk & Import HPP Web dengan Accurate Online Open API.
// Mendukung metode API Token (ACCURATE_API_TOKEN + ACCURATE_SIGNATURE_SECRET) maupun OAuth.
// Seluruh rahasia disimpan aman di Supabase Edge Function Secrets — TIDAK PERNAH ada di GitHub/frontend.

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

function getSecretStatus() {
  const apiToken = Deno.env.get('ACCURATE_API_TOKEN')?.trim() ?? '';
  const signatureSecret = Deno.env.get('ACCURATE_SIGNATURE_SECRET')?.trim() ?? '';
  const clientId = Deno.env.get('ACCURATE_CLIENT_ID')?.trim() ?? '';
  const clientSecret = Deno.env.get('ACCURATE_CLIENT_SECRET')?.trim() ?? '';
  const refreshToken = Deno.env.get('ACCURATE_REFRESH_TOKEN')?.trim() ?? '';
  const accessToken = Deno.env.get('ACCURATE_ACCESS_TOKEN')?.trim() ?? '';
  const dbId = Deno.env.get('ACCURATE_DB_ID')?.trim() ?? '';

  const hasApiTokenAuth = Boolean(apiToken && signatureSecret);
  const hasOAuthRefresh = Boolean(clientId && clientSecret && refreshToken);
  const ready = hasApiTokenAuth || hasOAuthRefresh || Boolean(accessToken);

  const missing: string[] = [];
  if (!ready) {
    if (!apiToken) missing.push('ACCURATE_API_TOKEN');
    if (!signatureSecret) missing.push('ACCURATE_SIGNATURE_SECRET');
  }

  return {
    ready,
    hasClientId: Boolean(clientId),
    hasClientSecret: Boolean(clientSecret),
    hasRefreshToken: Boolean(refreshToken),
    hasDirectToken: Boolean(accessToken || apiToken),
    hasDbId: Boolean(dbId),
    missing,
  };
}

async function parseJsonSafe(res: Response, context: string) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Respon tidak valid dari Accurate (${context}, HTTP ${res.status}).`);
  }
}

async function signAccurateTimestamp(timestamp: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(timestamp));
  const bytes = new Uint8Array(sig);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

interface AccurateClient {
  dbName: string;
  get: (pathAndQuery: string) => Promise<Record<string, unknown>>;
}

async function getAccurateAccessToken(): Promise<string> {
  const direct = Deno.env.get('ACCURATE_ACCESS_TOKEN')?.trim();
  if (direct) return direct;

  const clientId = Deno.env.get('ACCURATE_CLIENT_ID')?.trim();
  const clientSecret = Deno.env.get('ACCURATE_CLIENT_SECRET')?.trim();
  const refreshToken = Deno.env.get('ACCURATE_REFRESH_TOKEN')?.trim();

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error(
      'Kredensial Accurate belum lengkap di Supabase Secrets (butuh ACCURATE_API_TOKEN + ACCURATE_SIGNATURE_SECRET).'
    );
  }

  const basicAuth = btoa(`${clientId}:${clientSecret}`);
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });

  const res = await fetch('https://account.accurate.id/oauth/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });

  const json = await parseJsonSafe(res, 'oauth/token');
  if (!res.ok || !json.access_token) {
    throw new Error(json.error_description || json.error || 'Gagal refresh access token Accurate.');
  }
  return String(json.access_token);
}

async function connectAccurate(): Promise<AccurateClient> {
  const apiToken = Deno.env.get('ACCURATE_API_TOKEN')?.trim() ?? '';
  const signatureSecret = Deno.env.get('ACCURATE_SIGNATURE_SECRET')?.trim() ?? '';

  if (apiToken && signatureSecret) {
    const ts = new Date().toISOString();
    const sig = await signAccurateTimestamp(ts, signatureSecret);
    const infoRes = await fetch('https://account.accurate.id/api/api-token.do', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'X-Api-Timestamp': ts,
        'X-Api-Signature': sig,
      },
    });
    const infoJson = await parseJsonSafe(infoRes, 'api-token');
    const host = String(infoJson?.d?.database?.host ?? '');
    const dbName = String(infoJson?.d?.database?.alias ?? 'Database Accurate');
    if (!infoRes.ok || infoJson?.s === false || !host) {
      const msg = Array.isArray(infoJson?.d) ? infoJson.d.join(', ') : infoJson?.message || 'Gagal membuka database via API Token.';
      throw new Error(msg);
    }

    return {
      dbName,
      get: async (pathAndQuery: string) => {
        const reqTs = new Date().toISOString();
        const reqSig = await signAccurateTimestamp(reqTs, signatureSecret);
        const res = await fetch(`${host}/accurate/api${pathAndQuery}`, {
          headers: {
            Authorization: `Bearer ${apiToken}`,
            'X-Api-Timestamp': reqTs,
            'X-Api-Signature': reqSig,
          },
        });
        const json = await parseJsonSafe(res, pathAndQuery.split('?')[0]);
        if (!res.ok || json.s === false) {
          const msg = Array.isArray(json?.d) ? json.d.join(', ') : json?.message || 'Accurate API error';
          throw new Error(msg);
        }
        return json;
      },
    };
  }

  // Fallback OAuth2 Session Flow
  const accessToken = await getAccurateAccessToken();
  let dbId = Deno.env.get('ACCURATE_DB_ID')?.trim() ?? '';
  let dbName = 'Database Accurate';

  if (!dbId) {
    const listRes = await fetch('https://account.accurate.id/api/db-list.do', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const listJson = await parseJsonSafe(listRes, 'db-list');
    const dbs = (listJson?.d ?? []) as Array<{ id: number; alias?: string }>;
    if (!listRes.ok || dbs.length === 0) {
      throw new Error('Tidak ditemukan database Accurate yang aktif pada akun OAuth ini.');
    }
    dbId = String(dbs[0].id);
    dbName = dbs[0].alias ?? dbName;
  }

  const openRes = await fetch(`https://account.accurate.id/api/open-db.do?id=${encodeURIComponent(dbId)}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const openJson = await parseJsonSafe(openRes, 'open-db');
  if (!openRes.ok || !openJson?.host || !openJson?.session) {
    throw new Error(openJson?.d?.[0] || 'Gagal membuka sesi database Accurate (open-db.do).');
  }

  const host = String(openJson.host);
  const session = String(openJson.session);

  return {
    dbName,
    get: async (pathAndQuery: string) => {
      const res = await fetch(`${host}/accurate/api${pathAndQuery}`, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'X-Session-ID': session,
        },
      });
      const json = await parseJsonSafe(res, pathAndQuery.split('?')[0]);
      if (!res.ok || json.s === false) {
        const msg = Array.isArray(json?.d) ? json.d.join(', ') : json?.message || 'Accurate API error';
        throw new Error(msg);
      }
      return json;
    },
  };
}

function formatAccurateDate(isoDate: string): string {
  // Converts YYYY-MM-DD -> DD/MM/YYYY for Accurate Online filter
  const parts = isoDate.split('-');
  if (parts.length !== 3) return '01/09/2026';
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function parseAccurateDateToIso(rawDate: string | undefined | null): string | null {
  if (!rawDate) return null;
  const trimmed = String(rawDate).trim();
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  if (match) return `${match[3]}-${match[2]}-${match[1]}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  return null;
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
    const { data: callerProfile } = await adminClient
      .from('profiles')
      .select('id, role, is_active')
      .eq('id', callerAuth.user.id)
      .single();

    if (!callerProfile || !callerProfile.is_active || callerProfile.role !== 'ADMINISTRATOR') {
      return jsonResponse(403, { error: 'Hanya Administrator aktif yang dapat mengakses Sync Accurate.' });
    }

    const payload = await req.json();
    const action = String(payload.action ?? 'status');

    if (action === 'status') {
      return jsonResponse(200, { status: getSecretStatus() });
    }

    const acc = await connectAccurate();

    if (action === 'sync_categories') {
      const allCategories: Array<{ id: number; name: string; itemCount?: number }> = [];
      let page = 1;
      while (page <= 20) {
        const res = await acc.get(
          `/item-category/list.do?fields=id,name&sp.page=${page}&sp.pageSize=100`
        );
        const rows = (res.d ?? []) as Array<{ id: number; name: string }>;
        if (rows.length === 0) break;
        allCategories.push(...rows);
        const pageCount = Number(res.sp?.pageCount ?? 1);
        if (page >= pageCount) break;
        page += 1;
      }

      if (allCategories.length > 0) {
        const { data: existingMappings } = await adminClient
          .from('accurate_category_mappings')
          .select('accurate_category_name, target_category_id, action');

        const existingMap = new Map(
          (existingMappings ?? []).map((m) => [m.accurate_category_name, m])
        );

        const { data: webCats } = await adminClient.from('categories').select('id, name');
        const webCatByName = new Map(
          (webCats ?? []).map((c) => [c.name.trim().toUpperCase(), c.id])
        );

        const upsertRows = allCategories.map((cat) => {
          const prev = existingMap.get(cat.name);
          const autoMatchedId = webCatByName.get(cat.name.trim().toUpperCase()) ?? null;
          return {
            accurate_category_name: cat.name,
            accurate_category_id: cat.id,
            target_category_id: prev ? prev.target_category_id : autoMatchedId,
            action: prev ? prev.action : autoMatchedId ? 'MAP' : 'SKIP',
          };
        });

        const { error: upErr } = await adminClient
          .from('accurate_category_mappings')
          .upsert(upsertRows, { onConflict: 'accurate_category_name' });
        if (upErr) return jsonResponse(400, { error: upErr.message });
      }

      return jsonResponse(200, {
        success: true,
        dbName: acc.dbName,
        totalCategories: allCategories.length,
      });
    }

    if (action === 'preview_sync') {
      const hppSource =
        payload.hppSource === 'AVG_COST'
          ? 'AVG_COST'
          : payload.hppSource === 'INVOICE'
            ? 'INVOICE'
            : 'HIGHEST';
      const cutoffIso = String(payload.cutoffDate ?? '2026-09-01');

      const [{ data: mappings }, { data: existingProducts }, { data: pendingReqs }] = await Promise.all([
        adminClient.from('accurate_category_mappings').select('*'),
        adminClient.from('products').select('id, kode_barang, nama_produk, category_id, hpp_beli, konversi_satuan, is_active, accurate_item_id'),
        adminClient.from('hpp_change_requests').select('product_id, invoice_no, hpp_baru').eq('status', 'PENDING'),
      ]);

      const activeMapByAccName = new Map<string, string>();
      for (const m of mappings ?? []) {
        if (m.action === 'MAP' && m.target_category_id) {
          activeMapByAccName.set(m.accurate_category_name.trim().toUpperCase(), m.target_category_id);
        }
      }

      if (activeMapByAccName.size === 0) {
        return jsonResponse(400, {
          error: 'Belum ada Mapping Kategori Accurate yang aktif. Tarik & petakan kategori di Master Produk terlebih dahulu.',
        });
      }

      // 1. Pull active inventory items (suspended = false)
      const activeItems: Array<{
        id: number;
        no: string;
        name: string;
        itemCategory?: { name?: string };
        unit1?: { name?: string };
        avgCost?: number;
        cost?: number;
        suspended?: boolean;
      }> = [];

      let page = 1;
      while (page <= 30) {
        const res = await acc.get(
          `/item/list.do?fields=id,no,name,itemType,suspended,itemCategory,unit1,avgCost,cost&filter.suspended=false&filter.itemType=INVENTORY&sp.page=${page}&sp.pageSize=100`
        );
        const rows = (res.d ?? []) as typeof activeItems;
        if (rows.length === 0) break;
        activeItems.push(...rows);
        const pageCount = Number((res.sp as { pageCount?: number } | undefined)?.pageCount ?? 1);
        if (page >= pageCount) break;
        page += 1;
      }

      // 2. Collect ALL purchase invoice candidates >= cutoffDate across all suppliers
      interface InvoiceCandidate {
        price: number;
        invoiceNo: string;
        transDateIso: string | null;
        vendor: string;
      }
      const invoicesByItemId = new Map<number, InvoiceCandidate[]>();

      if (hppSource !== 'AVG_COST') {
        const cutoffFormatted = formatAccurateDate(cutoffIso);
        const allInvoices: Array<{ id: number; number: string; transDate: string; vendor?: { name?: string } }> = [];
        let invPage = 1;
        while (invPage <= 20) {
          const invList = await acc.get(
            `/purchase-invoice/list.do?fields=id,number,transDate,vendor&filter.transDate.op=GREATER_EQUAL_THAN&filter.transDate.val=${encodeURIComponent(cutoffFormatted)}&sp.sort=transDate|desc&sp.page=${invPage}&sp.pageSize=50`
          );
          const rows = (invList.d ?? []) as typeof allInvoices;
          if (rows.length === 0) break;
          allInvoices.push(...rows);
          const pageCount = Number((invList.sp as { pageCount?: number } | undefined)?.pageCount ?? 1);
          if (invPage >= pageCount) break;
          invPage += 1;
        }

        // Batch 4 at a time to respect Accurate's 8 req/sec rate limit
        for (let i = 0; i < allInvoices.length; i += 4) {
          const batch = allInvoices.slice(i, i + 4);
          const details = await Promise.all(
            batch.map((inv) => acc.get(`/purchase-invoice/detail.do?id=${inv.id}`).catch(() => null))
          );
          for (const d of details) {
            const inv = (d as { d?: { number?: string; transDate?: string; vendor?: { name?: string }; detailItem?: Array<{ item?: { id?: number }; unitPrice?: number }> } } | null)?.d;
            if (!inv?.detailItem) continue;
            const invNo = String(inv.number ?? '').trim();
            const transDateIso = parseAccurateDateToIso(inv.transDate);
            const vendorName = String(inv.vendor?.name ?? '').trim();

            for (const line of inv.detailItem) {
              const itemId = Number(line?.item?.id ?? 0);
              const unitPrice = Number(line?.unitPrice ?? 0);
              if (itemId > 0 && unitPrice > 0) {
                const list = invoicesByItemId.get(itemId) ?? [];
                if (!list.some((x) => x.invoiceNo === invNo && Math.abs(x.price - unitPrice) < 0.01)) {
                  list.push({
                    price: unitPrice,
                    invoiceNo: invNo,
                    transDateIso,
                    vendor: vendorName,
                  });
                  invoicesByItemId.set(itemId, list);
                }
              }
            }
          }
        }
      }

      const pendingKeys = new Set(
        (pendingReqs ?? []).map(
          (r) => `${r.product_id}|${r.invoice_no ?? ''}|${Math.round(Number(r.hpp_baru))}`
        )
      );

      const prodByAccId = new Map((existingProducts ?? []).filter((p) => p.accurate_item_id).map((p) => [p.accurate_item_id!, p]));
      const prodByKode = new Map((existingProducts ?? []).map((p) => [p.kode_barang.trim().toUpperCase(), p]));
      const seenAccIds = new Set<number>();

      const newProducts: Array<Record<string, unknown>> = [];
      const hppChanges: Array<Record<string, unknown>> = [];
      let skippedByCategory = 0;
      let unchangedCount = 0;

      for (const item of activeItems) {
        if (item.suspended) continue;
        const accCatName = String(item.itemCategory?.name ?? '').trim();
        const targetCatId = activeMapByAccName.get(accCatName.toUpperCase());
        if (!targetCatId) {
          skippedByCategory += 1;
          continue;
        }

        seenAccIds.add(item.id);
        const existing = prodByAccId.get(item.id) ?? prodByKode.get(item.no.trim().toUpperCase());
        const conv = Number(existing?.konversi_satuan ?? 1) || 1;
        const avgUnitHpp = Math.max(0, Math.round(Number(item.avgCost ?? item.cost ?? 0) / conv));
        const currentHpp = Number(existing?.hpp_beli ?? 0);

        const rawInvoices = (invoicesByItemId.get(item.id) ?? []).map((inv) => ({
          ...inv,
          unitHpp: Math.max(0, Math.round(inv.price / conv)),
        }));
        rawInvoices.sort((a, b) => b.unitHpp - a.unitHpp);

        const candidateProposals: Array<{
          hpp_baru: number;
          invoice_no: string | null;
          invoice_date: string | null;
          supplier_name: string | null;
          notes: string;
        }> = [];

        if (hppSource === 'AVG_COST') {
          if (avgUnitHpp > 0) {
            candidateProposals.push({
              hpp_baru: avgUnitHpp,
              invoice_no: 'AVG-COST',
              invoice_date: null,
              supplier_name: 'Accurate Rata-Rata',
              notes: 'Tarikan HPP Rata-Rata (avgCost) Accurate',
            });
          }
        } else if (hppSource === 'INVOICE') {
          if (rawInvoices.length > 0) {
            for (const inv of rawInvoices) {
              candidateProposals.push({
                hpp_baru: inv.unitHpp,
                invoice_no: inv.invoiceNo || null,
                invoice_date: inv.transDateIso,
                supplier_name: inv.vendor || null,
                notes: 'Faktur pembelian Accurate (>= cut-off)',
              });
            }
          } else if (avgUnitHpp > 0) {
            candidateProposals.push({
              hpp_baru: avgUnitHpp,
              invoice_no: 'AVG-COST',
              invoice_date: null,
              supplier_name: 'Accurate Rata-Rata',
              notes: 'Fallback avgCost (belum ada faktur >= cut-off)',
            });
          }
        } else {
          // HIGHEST mode: send ALL distinct supplier invoices >= cutoff + avgCost for comparison & MAX approval
          for (const inv of rawInvoices) {
            candidateProposals.push({
              hpp_baru: inv.unitHpp,
              invoice_no: inv.invoiceNo || null,
              invoice_date: inv.transDateIso,
              supplier_name: inv.vendor || null,
              notes: 'Faktur pembelian Accurate (>= cut-off)',
            });
          }
          const alreadyHasSameAvg = candidateProposals.some((c) => c.hpp_baru === avgUnitHpp);
          if (avgUnitHpp > 0 && !alreadyHasSameAvg) {
            candidateProposals.push({
              hpp_baru: avgUnitHpp,
              invoice_no: 'AVG-COST',
              invoice_date: null,
              supplier_name: 'Accurate Rata-Rata',
              notes: 'Pembanding HPP Rata-Rata (avgCost) Accurate',
            });
          }
        }

        const recommendedMaxHpp = candidateProposals.reduce((mx, c) => Math.max(mx, c.hpp_baru), 0);

        if (!existing) {
          // Insert new products at hpp_beli = 0 so every HPP is reviewed in Approval Harga first
          newProducts.push({
            accurate_item_id: item.id,
            accurate_category_name: accCatName,
            kode_barang: item.no.trim(),
            nama_produk: item.name.trim(),
            category_id: targetCatId,
            satuan: item.unit1?.name ?? 'Pcs',
            hpp_beli: recommendedMaxHpp,
            hpp_source: rawInvoices.length > 0 ? 'ACCURATE_API' : 'ACCURATE_AVG',
          });
          for (const cp of candidateProposals) {
            hppChanges.push({
              product_id: null,
              kode_barang: item.no.trim(),
              nama_produk: item.name.trim(),
              hpp_lama: 0,
              hpp_baru: cp.hpp_baru,
              invoice_no: cp.invoice_no,
              invoice_date: cp.invoice_date,
              supplier_name: cp.supplier_name,
              notes: cp.notes,
            });
          }
        } else {
          const validChanges = candidateProposals.filter(
            (cp) =>
              cp.hpp_baru > 0 &&
              Math.abs(cp.hpp_baru - currentHpp) >= 1 &&
              !pendingKeys.has(`${existing.id}|${cp.invoice_no ?? ''}|${cp.hpp_baru}`)
          );
          if (validChanges.length > 0 && recommendedMaxHpp !== currentHpp) {
            for (const cp of validChanges) {
              hppChanges.push({
                product_id: existing.id,
                kode_barang: existing.kode_barang,
                nama_produk: existing.nama_produk,
                hpp_lama: currentHpp,
                hpp_baru: cp.hpp_baru,
                invoice_no: cp.invoice_no,
                invoice_date: cp.invoice_date,
                supplier_name: cp.supplier_name,
                notes: cp.notes,
              });
            }
          } else {
            unchangedCount += 1;
          }
        }
      }

      const deactivatedItems = (existingProducts ?? [])
        .filter((p) => p.accurate_item_id && p.is_active && !seenAccIds.has(p.accurate_item_id))
        .map((p) => ({ id: p.id, kode_barang: p.kode_barang, nama_produk: p.nama_produk }));

      return jsonResponse(200, {
        success: true,
        dbName: acc.dbName,
        hppSource,
        cutoffDate: cutoffIso,
        totalFetchedActive: activeItems.length,
        skippedByCategory,
        unchangedCount,
        newProducts,
        hppChanges,
        deactivatedItems,
      });
    }

    if (action === 'apply_sync') {
      const newProducts = Array.isArray(payload.newProducts) ? payload.newProducts : [];
      const hppChanges = Array.isArray(payload.hppChanges) ? payload.hppChanges : [];
      const deactivatedIds = Array.isArray(payload.deactivatedIds) ? payload.deactivatedIds : [];

      const kodeToProductId = new Map<string, string>();
      if (newProducts.length > 0) {
        const nowIso = new Date().toISOString();
        const insertRows = newProducts.map((np: Record<string, unknown>) => ({
          kode_barang: String(np.kode_barang ?? '').trim(),
          nama_produk: String(np.nama_produk ?? '').trim(),
          category_id: String(np.category_id ?? ''),
          satuan: String(np.satuan ?? 'Pcs'),
          // New items wait at HPP 0 until Admin approves their HPP in Approval Harga
          hpp_beli: 0,
          accurate_item_id: Number(np.accurate_item_id) || null,
          accurate_category_name: np.accurate_category_name ? String(np.accurate_category_name) : null,
          hpp_source: 'ACCURATE_API',
          last_hpp_sync_at: nowIso,
          is_active: true,
        }));
        const { data: insertedRows, error: insErr } = await adminClient
          .from('products')
          .upsert(insertRows, { onConflict: 'kode_barang' })
          .select('id, kode_barang');
        if (insErr) return jsonResponse(400, { error: insErr.message });
        for (const r of insertedRows ?? []) {
          kodeToProductId.set(r.kode_barang.trim().toUpperCase(), r.id);
        }
      }

      const resolvedReqRows = hppChanges
        .map((hc: Record<string, unknown>) => {
          const resolvedId =
            hc.product_id
              ? String(hc.product_id)
              : kodeToProductId.get(String(hc.kode_barang ?? '').trim().toUpperCase()) ?? null;
          if (!resolvedId) return null;
          return {
            product_id: resolvedId,
            source: 'ACCURATE_API',
            invoice_no: hc.invoice_no ? String(hc.invoice_no) : null,
            invoice_date: hc.invoice_date ? String(hc.invoice_date) : null,
            supplier_name: hc.supplier_name ? String(hc.supplier_name) : null,
            hpp_lama: Number(hc.hpp_lama ?? 0),
            hpp_baru: Math.max(0, Number(hc.hpp_baru ?? 0)),
            status: 'PENDING',
            requested_by: callerProfile.id,
            notes: hc.notes ? String(hc.notes) : 'Tarikan otomatis Accurate Online API',
          };
        })
        .filter((row): row is NonNullable<typeof row> => row !== null);

      if (resolvedReqRows.length > 0) {
        const { error: reqErr } = await adminClient.from('hpp_change_requests').insert(resolvedReqRows);
        if (reqErr) return jsonResponse(400, { error: reqErr.message });
      }

      if (deactivatedIds.length > 0) {
        const { error: deactErr } = await adminClient
          .from('products')
          .update({ is_active: false })
          .in('id', deactivatedIds.map(String));
        if (deactErr) return jsonResponse(400, { error: deactErr.message });
      }

      return jsonResponse(200, {
        success: true,
        insertedProducts: newProducts.length,
        queuedApprovals: resolvedReqRows.length,
        deactivatedCount: deactivatedIds.length,
      });
    }

    return jsonResponse(400, { error: 'Action Accurate tidak dikenal.' });
  } catch (err) {
    return jsonResponse(500, { error: err instanceof Error ? err.message : 'Internal server error' });
  }
});
