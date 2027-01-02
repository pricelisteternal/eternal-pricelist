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

async function fetchAccurateWithRetry(
  doFetch: () => Promise<Response>,
  context: string
): Promise<Record<string, unknown>> {
  const backoffs = [350, 800, 1600, 2500];
  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= backoffs.length; attempt++) {
    try {
      const res = await doFetch();
      if (res.status === 429 || res.status >= 500) {
        if (attempt < backoffs.length) {
          await new Promise((r) => setTimeout(r, backoffs[attempt]));
          continue;
        }
      }
      const json = await parseJsonSafe(res, context);
      if (!res.ok || json.s === false) {
        const msg = Array.isArray(json?.d) ? json.d.join(', ') : json?.message || 'Accurate API error';
        throw new Error(msg);
      }
      return json;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < backoffs.length) {
        await new Promise((r) => setTimeout(r, backoffs[attempt]));
        continue;
      }
    }
  }
  throw lastError ?? new Error(`Accurate request failed (${context})`);
}

function roundHpp2(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 100) / 100;
}

function ceilHpp1(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const clean = Math.round(value * 1e4) / 1e4;
  return Math.ceil(clean);
}

function formatRpLabel(value: number): string {
  const r = roundHpp2(value);
  return `Rp ${r.toLocaleString('id-ID', {
    minimumFractionDigits: Number.isInteger(r) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

interface AccurateClient {
  dbName: string;
  host: string;
  get: (pathAndQuery: string) => Promise<Record<string, unknown>>;
  getAccount: (pathAndQuery: string) => Promise<Record<string, unknown>>;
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

async function connectAccurate(preferredHost?: string): Promise<AccurateClient> {
  const apiToken = Deno.env.get('ACCURATE_API_TOKEN')?.trim() ?? '';
  const signatureSecret = Deno.env.get('ACCURATE_SIGNATURE_SECRET')?.trim() ?? '';

  if (apiToken && signatureSecret) {
    const cleanPreferred = (preferredHost ?? '').trim();
    const isValidAccurateHost = /^https:\/\/[a-z0-9-]+\.accurate\.id$/i.test(cleanPreferred);

    let host = cleanPreferred;
    let dbName = 'Database Accurate';

    if (!isValidAccurateHost) {
      const infoJson = (await fetchAccurateWithRetry(async () => {
        const ts = new Date().toISOString();
        const sig = await signAccurateTimestamp(ts, signatureSecret);
        return fetch('https://account.accurate.id/api/api-token.do', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiToken}`,
            'X-Api-Timestamp': ts,
            'X-Api-Signature': sig,
          },
        });
      }, 'api-token')) as {
        d?: { database?: { host?: string; alias?: string } };
      };
      host = String(infoJson?.d?.database?.host ?? '');
      dbName = String(infoJson?.d?.database?.alias ?? dbName);
      if (!host) {
        throw new Error('Host database Accurate tidak ditemukan dari API Token.');
      }
    }

    return {
      dbName,
      host,
      get: async (pathAndQuery: string) => {
        const context = pathAndQuery.split('?')[0];
        return fetchAccurateWithRetry(async () => {
          const reqTs = new Date().toISOString();
          const reqSig = await signAccurateTimestamp(reqTs, signatureSecret);
          return fetch(`${host}/accurate/api${pathAndQuery}`, {
            headers: {
              Authorization: `Bearer ${apiToken}`,
              'X-Api-Timestamp': reqTs,
              'X-Api-Signature': reqSig,
            },
          });
        }, context);
      },
      getAccount: async (pathAndQuery: string) => {
        const context = pathAndQuery.split('?')[0];
        return fetchAccurateWithRetry(async () => {
          const reqTs = new Date().toISOString();
          const reqSig = await signAccurateTimestamp(reqTs, signatureSecret);
          return fetch(`https://account.accurate.id/api${pathAndQuery}`, {
            headers: {
              Authorization: `Bearer ${apiToken}`,
              'X-Api-Timestamp': reqTs,
              'X-Api-Signature': reqSig,
            },
          });
        }, context);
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
    host,
    get: async (pathAndQuery: string) => {
      const context = pathAndQuery.split('?')[0];
      return fetchAccurateWithRetry(
        () =>
          fetch(`${host}/accurate/api${pathAndQuery}`, {
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'X-Session-ID': session,
            },
          }),
        context
      );
    },
    getAccount: async (pathAndQuery: string) => {
      const context = pathAndQuery.split('?')[0];
      return fetchAccurateWithRetry(
        () =>
          fetch(`https://account.accurate.id/api${pathAndQuery}`, {
            headers: {
              Authorization: `Bearer ${accessToken}`,
            },
          }),
        context
      );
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

    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const payload = await req.json();
    const action = String(payload.action ?? 'status');
    const bearerToken = authHeader.replace(/^Bearer\s+/i, '').trim();
    let isServiceCaller = Boolean(bearerToken && bearerToken === serviceRoleKey);
    let callerUserId: string | null = null;

    if (!isServiceCaller && bearerToken) {
      const callerClient = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data: callerAuth, error: callerErr } = await callerClient.auth.getUser();
      if (!callerErr && callerAuth.user) {
        callerUserId = callerAuth.user.id;
        const { data: callerProfile } = await adminClient
          .from('profiles')
          .select('id, role, is_active')
          .eq('id', callerAuth.user.id)
          .single();

        if (!callerProfile || !callerProfile.is_active) {
          return jsonResponse(403, { error: 'Akun tidak aktif.' });
        }

        const isAdminRole = callerProfile.role === 'ADMINISTRATOR';
        if (!isAdminRole) {
          const { data: rolePerm } = await adminClient
            .from('app_roles')
            .select('can_edit_hpp, can_manage_stock, can_view_supplier_prices')
            .eq('code', callerProfile.role)
            .maybeSingle();

          const allowed =
            (action === 'sync_categories' && Boolean(rolePerm?.can_edit_hpp)) ||
            ([
              'sync_stocks',
              'sync_stock_analytics',
              'list_delivery_orders',
              'scan_delivery_batch',
              'save_delivery_analytics',
            ].includes(action) &&
              Boolean(rolePerm?.can_manage_stock)) ||
            (action === 'sync_suppliers' && Boolean(rolePerm?.can_view_supplier_prices || rolePerm?.can_manage_stock));

          if (!allowed) {
            return jsonResponse(403, { error: 'Akses Sync Accurate dibatasi untuk Administrator atau Tim Pembelian.' });
          }
        }
      } else {
        const probeClient = createClient(supabaseUrl, bearerToken);
        const { error: adminProbeErr } = await probeClient.auth.admin.listUsers({ page: 1, perPage: 1 });
        if (adminProbeErr) {
          return jsonResponse(401, { error: 'Sesi tidak valid atau sudah kedaluwarsa.' });
        }
        isServiceCaller = true;
      }
    } else if (!bearerToken) {
      return jsonResponse(401, { error: 'Authorization header diperlukan.' });
    }

    if (action === 'status') {
      return jsonResponse(200, { status: getSecretStatus() });
    }

    const preferredHost = typeof payload.apiHost === 'string' ? payload.apiHost : undefined;
    const acc = await connectAccurate(preferredHost);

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

    if (action === 'inspect_item') {
      const targetCode = String(payload.kodeBarang ?? '').trim().toUpperCase();
      const cutoffIso = String(payload.cutoffDate ?? '2026-09-01');
      if (!targetCode) return jsonResponse(400, { error: 'kodeBarang wajib diisi.' });

      const itemListRes = await acc.get(
        `/item/list.do?fields=id,no,name,itemType,suspended,itemCategory,unit1,unit2,ratio2,unit3,ratio3,unit4,ratio4,unit5,ratio5,avgCost,cost&filter.keywords.op=EQUAL&filter.keywords.val=${encodeURIComponent(targetCode)}&sp.page=1&sp.pageSize=20`
      );
      const matchedItems = ((itemListRes.d ?? []) as Array<Record<string, unknown>>).filter(
        (it) => String(it.no ?? '').trim().toUpperCase() === targetCode
      );
      if (matchedItems.length === 0) {
        return jsonResponse(404, { error: `Barang ${targetCode} tidak ditemukan di Accurate.` });
      }
      const itemSummary = matchedItems[0];
      const itemId = Number(itemSummary.id);
      const itemDetailRes = await acc.get(`/item/detail.do?id=${itemId}`).catch(() => null);
      const itemDetail = (itemDetailRes as { d?: Record<string, unknown> } | null)?.d ?? null;

      const cutoffFormatted = formatAccurateDate(cutoffIso);
      const invListRes = await acc.get(
        `/purchase-invoice/list.do?fields=id,number,transDate,vendor&filter.transDate.op=GREATER_EQUAL_THAN&filter.transDate.val=${encodeURIComponent(cutoffFormatted)}&sp.sort=transDate|desc&sp.page=1&sp.pageSize=100`
      );
      const invRows = (invListRes.d ?? []) as Array<{ id: number; number: string; transDate: string }>;
      const matchingLines: Array<Record<string, unknown>> = [];
      for (let i = 0; i < invRows.length; i += 4) {
        const batch = invRows.slice(i, i + 4);
        const details = await Promise.all(
          batch.map((inv) => acc.get(`/purchase-invoice/detail.do?id=${inv.id}`).catch(() => null))
        );
        for (const d of details) {
          const inv = (d as { d?: Record<string, unknown> } | null)?.d;
          const lines = (inv?.detailItem ?? []) as Array<Record<string, unknown>>;
          const expenses = (inv?.detailExpense ?? []) as Array<Record<string, unknown>>;
          const invoiceItemSubtotal = lines.reduce(
            (accSum, l) => accSum + (Number(l.totalPrice ?? 0) || Number(l.unitPrice ?? 0) * Number(l.quantity ?? 0)),
            0
          );
          const invoiceItemQtySum = lines.reduce((accSum, l) => accSum + (Number(l.quantity ?? 0) || 0), 0);
          for (const line of lines) {
            const lineItem = line.item as { id?: number; no?: string } | undefined;
            if (Number(lineItem?.id ?? 0) === itemId) {
              matchingLines.push({
                invoiceNo: inv?.number,
                transDate: inv?.transDate,
                vendor: (inv?.vendor as { name?: string } | undefined)?.name ?? null,
                rate: inv?.rate ?? null,
                subTotal: inv?.subTotal ?? null,
                totalExpense: inv?.totalExpense ?? null,
                totalAmount: inv?.totalAmount ?? null,
                cashDiscount: inv?.cashDiscount ?? null,
                cashDiscPercent: inv?.cashDiscPercent ?? null,
                tax1Amount: inv?.tax1Amount ?? null,
                inclusiveTax: inv?.inclusiveTax ?? null,
                invoiceItemSubtotal,
                invoiceItemQtySum,
                lineKeys: Object.keys(line),
                rawLine: line,
                detailExpense: expenses,
              });
            }
          }
        }
      }

      return jsonResponse(200, {
        success: true,
        item: {
          id: itemSummary.id,
          no: itemSummary.no,
          name: itemSummary.name,
          unit1: itemDetail?.unit1 ?? itemSummary.unit1 ?? null,
          unit2: itemDetail?.unit2 ?? itemSummary.unit2 ?? null,
          ratio2: itemDetail?.ratio2 ?? itemSummary.ratio2 ?? null,
          unit3: itemDetail?.unit3 ?? itemSummary.unit3 ?? null,
          ratio3: itemDetail?.ratio3 ?? itemSummary.ratio3 ?? null,
          avgCost: itemDetail?.avgCost ?? itemSummary.avgCost ?? null,
          cost: itemDetail?.cost ?? itemSummary.cost ?? null,
        },
        totalInvoicesScannedSample: invRows.length,
        matchingLines,
      });
    }

    if (action === 'inspect_stock_sample') {
      const targetCode = String(payload.kodeBarang ?? '100032').trim().toUpperCase();
      const fromIso = String(payload.fromDate ?? '2026-07-01');
      const toIso = String(payload.toDate ?? '2026-12-31');
      const fromFmt = formatAccurateDate(fromIso);
      const toFmt = formatAccurateDate(toIso);

      const safeCall = async (fn: () => Promise<Record<string, unknown>>) => {
        try {
          return await fn();
        } catch (err) {
          return { _error: err instanceof Error ? err.message : String(err) };
        }
      };

      const [approvedScopes, warehouses, itemListRes, listStockRes, getStockRes, mutationSummaryRes, salesInvRes, deliveryOrderRes, itemTransferRes, itemAdjustRes] =
        await Promise.all([
          safeCall(() => acc.getAccount('/approved-scope.do')),
          safeCall(() => acc.get('/warehouse/list.do?fields=id,name&sp.page=1&sp.pageSize=30')),
          safeCall(() =>
            acc.get(
              `/item/list.do?fields=id,no,name,availableToSell,quantity&filter.keywords.op=EQUAL&filter.keywords.val=${encodeURIComponent(targetCode)}&sp.page=1&sp.pageSize=10`
            )
          ),
          safeCall(() => acc.get('/item/list-stock.do?sp.page=1&sp.pageSize=10')),
          safeCall(() => acc.get(`/item/get-stock.do?no=${encodeURIComponent(targetCode)}`)),
          safeCall(() =>
            acc.get(
              `/report/stock-mutation-summary.do?itemNo=${encodeURIComponent(targetCode)}&filter.fromDate=${encodeURIComponent(fromFmt)}&filter.toDate=${encodeURIComponent(toFmt)}`
            )
          ),
          safeCall(() => acc.get('/sales-invoice/list.do?fields=id,number,transDate&sp.page=1&sp.pageSize=3')),
          safeCall(() => acc.get('/delivery-order/list.do?fields=id,number,transDate&sp.page=1&sp.pageSize=3')),
          safeCall(() => acc.get('/item-transfer/list.do?fields=id,number,transDate&sp.page=1&sp.pageSize=3')),
          safeCall(() => acc.get('/item-adjustment/list.do?fields=id,number,transDate&sp.page=1&sp.pageSize=3')),
        ]);

      const matchedItems = ((itemListRes as { d?: Array<Record<string, unknown>> })?.d ?? []).filter(
        (it) => String(it.no ?? '').trim().toUpperCase() === targetCode
      );
      const itemId = Number(matchedItems[0]?.id ?? 0);
      const itemDetail =
        itemId > 0 ? await safeCall(() => acc.get(`/item/detail.do?id=${itemId}`)) : null;

      return jsonResponse(200, {
        success: true,
        dbName: acc.dbName,
        targetCode,
        approvedScopes,
        warehouses,
        itemSummary: matchedItems[0] ?? null,
        itemDetailWarehouses: (itemDetail as { d?: Record<string, unknown> } | null)?.d?.detailWarehouseData ?? null,
        getStockRes,
        listStockSampleCount: Array.isArray((listStockRes as { d?: unknown[] })?.d)
          ? (listStockRes as { d: unknown[] }).d.length
          : listStockRes,
        listStockFirst2: Array.isArray((listStockRes as { d?: unknown[] })?.d)
          ? (listStockRes as { d: unknown[] }).d.slice(0, 2)
          : null,
        stockMutationSummary: mutationSummaryRes,
        scopeProbes: {
          salesInvoice: salesInvRes,
          deliveryOrder: deliveryOrderRes,
          itemTransfer: itemTransferRes,
          itemAdjustment: itemAdjustRes,
        },
      });
    }

    if (action === 'preview_sync' || action === 'sync_suppliers') {
      const isSupplierOnly = action === 'sync_suppliers';
      const hppSource =
        payload.hppSource === 'AVG_COST'
          ? 'AVG_COST'
          : payload.hppSource === 'INVOICE'
            ? 'INVOICE'
            : 'HIGHEST';
      const cutoffIso = String(payload.cutoffDate ?? '2026-09-01');
      const endDateIso = payload.endDate ? String(payload.endDate).slice(0, 10) : null;

      const [{ data: mappings }, { data: existingProducts }, { data: pendingReqs }] = await Promise.all([
        adminClient.from('accurate_category_mappings').select('*'),
        adminClient.from('products').select('id, kode_barang, nama_produk, category_id, hpp_beli, nilai_satuan_accurate, konversi_satuan, is_active, accurate_item_id'),
        isSupplierOnly
          ? Promise.resolve({ data: [] as Array<{ product_id: string; invoice_no: string | null; hpp_baru: number }> })
          : adminClient.from('hpp_change_requests').select('product_id, invoice_no, hpp_baru').eq('status', 'PENDING'),
      ]);

      const activeMapByAccName = new Map<string, string>();
      for (const m of mappings ?? []) {
        if (m.action === 'MAP' && m.target_category_id) {
          activeMapByAccName.set(m.accurate_category_name.trim().toUpperCase(), m.target_category_id);
        }
      }

      if (!isSupplierOnly && activeMapByAccName.size === 0) {
        return jsonResponse(400, {
          error: 'Belum ada Mapping Kategori Accurate yang aktif. Tarik & petakan kategori di Master Produk terlebih dahulu.',
        });
      }

      // 1. Pull active inventory items (suspended = false) with multi-unit ratios
      interface AccurateItemRow {
        id: number;
        no: string;
        name: string;
        itemCategory?: { name?: string };
        unit1?: { name?: string };
        unit2?: { name?: string };
        ratio2?: number;
        unit3?: { name?: string };
        ratio3?: number;
        unit4?: { name?: string };
        ratio4?: number;
        unit5?: { name?: string };
        ratio5?: number;
        balanceUnitCost?: number;
        avgCost?: number;
        cost?: number;
        suspended?: boolean;
      }
      const activeItems: AccurateItemRow[] = [];

      let page = 1;
      while (page <= 30) {
        const res = await acc.get(
          `/item/list.do?fields=id,no,name,itemType,suspended,itemCategory,unit1,unit2,ratio2,unit3,ratio3,unit4,ratio4,unit5,ratio5,balanceUnitCost,cost&filter.suspended=false&filter.itemType=INVENTORY&sp.page=${page}&sp.pageSize=100`
        );
        const rows = (res.d ?? []) as AccurateItemRow[];
        if (rows.length === 0) break;
        activeItems.push(...rows);
        const pageCount = Number((res.sp as { pageCount?: number } | undefined)?.pageCount ?? 1);
        if (page >= pageCount) break;
        page += 1;
      }

      const itemUnitMetaById = new Map<
        number,
        { baseUnitName: string; ratiosByUnitName: Map<string, number> }
      >();
      for (const it of activeItems) {
        const baseName = String(it.unit1?.name ?? 'PCS').trim();
        const rMap = new Map<string, number>();
        if (baseName) rMap.set(baseName.toUpperCase(), 1);
        const multiPairs: Array<[string | undefined, number | undefined]> = [
          [it.unit2?.name, it.ratio2],
          [it.unit3?.name, it.ratio3],
          [it.unit4?.name, it.ratio4],
          [it.unit5?.name, it.ratio5],
        ];
        for (const [uName, uRatio] of multiPairs) {
          const cleanU = String(uName ?? '').trim().toUpperCase();
          const cleanR = Number(uRatio ?? 0);
          if (cleanU && Number.isFinite(cleanR) && cleanR > 0) {
            rMap.set(cleanU, cleanR);
          }
        }
        itemUnitMetaById.set(it.id, { baseUnitName: baseName || 'Pcs', ratiosByUnitName: rMap });
      }

      // 2. Collect ALL purchase invoice candidates >= cutoffDate across all suppliers
      interface InvoiceCandidate {
        price: number;
        rawLinePrice: number;
        allocatedExpensePerUnit: number;
        lineRatio: number;
        unitName: string;
        qty: number;
        invoiceNo: string;
        transDateIso: string | null;
        vendor: string;
      }
      const invoicesByItemId = new Map<number, InvoiceCandidate[]>();
      let invoicesScannedCount = 0;
      let failedInvoiceDetailsCount = 0;

      if (hppSource !== 'AVG_COST') {
        const cutoffFormatted = formatAccurateDate(cutoffIso);
        const allInvoices: Array<{ id: number; number: string; transDate: string; vendor?: { name?: string } }> = [];
        let invPage = 1;
        while (invPage <= 30) {
          const invList = await acc.get(
            `/purchase-invoice/list.do?fields=id,number,transDate,vendor&filter.transDate.op=GREATER_EQUAL_THAN&filter.transDate.val=${encodeURIComponent(cutoffFormatted)}&sp.sort=transDate|desc&sp.page=${invPage}&sp.pageSize=100`
          );
          const rows = (invList.d ?? []) as typeof allInvoices;
          if (rows.length === 0) break;
          let hitBeforeCutoff = false;
          for (const row of rows) {
            const iso = parseAccurateDateToIso(row.transDate);
            if (iso && iso < cutoffIso) {
              hitBeforeCutoff = true;
              continue;
            }
            if (iso && endDateIso && iso > endDateIso) {
              continue;
            }
            allInvoices.push(row);
          }
          if (hitBeforeCutoff) break;
          const pageCount = Number((invList.sp as { pageCount?: number } | undefined)?.pageCount ?? 1);
          if (invPage >= pageCount) break;
          invPage += 1;
        }
        invoicesScannedCount = allInvoices.length;

        // Batch 4 at a time (with retry in acc.get) to respect Accurate rate limits
        for (let i = 0; i < allInvoices.length; i += 4) {
          const batch = allInvoices.slice(i, i + 4);
          const details = await Promise.all(
            batch.map(async (inv) => {
              try {
                return await acc.get(`/purchase-invoice/detail.do?id=${inv.id}`);
              } catch {
                failedInvoiceDetailsCount += 1;
                return null;
              }
            })
          );
          for (const d of details) {
            const inv = (d as {
              d?: {
                number?: string;
                transDate?: string;
                rate?: number;
                vendor?: { name?: string };
                detailItem?: Array<{
                  item?: { id?: number; unit1?: { name?: string } };
                  itemUnit?: { name?: string; ratio?: number } | string;
                  itemUnitName?: string;
                  unitRatio?: number;
                  ratio?: number;
                  quantity?: number;
                  unitPrice?: number;
                  totalPrice?: number;
                }>;
                detailExpense?: Array<{
                  expenseAmount?: number;
                  amount?: number;
                  allocateToItemCost?: boolean | string;
                }>;
              };
            } | null)?.d;
            if (!inv?.detailItem) continue;
            const invNo = String(inv.number ?? '').trim();
            const transDateIso = parseAccurateDateToIso(inv.transDate);
            if (transDateIso && transDateIso < cutoffIso) continue;
            const vendorName = String(inv.vendor?.name ?? '').trim();
            const fxRate = Number(inv.rate ?? 1);
            const effectiveRate = Number.isFinite(fxRate) && fxRate > 0 ? fxRate : 1;

            // Total biaya tambahan faktur dengan "Alokasi ke Barang = Ya"
            const allocatedExpenseTotal = (inv.detailExpense ?? []).reduce((sum, exp) => {
              const allocFlag = exp?.allocateToItemCost === true || exp?.allocateToItemCost === 'true';
              const amt = Number(exp?.expenseAmount ?? exp?.amount ?? 0);
              if (!allocFlag || !Number.isFinite(amt) || amt <= 0) return sum;
              return sum + amt * effectiveRate;
            }, 0);

            // Hitung total nilai seluruh baris barang di faktur sebagai dasar alokasi proporsional Accurate
            const allLinesBaseTotal = inv.detailItem.reduce((sum, l) => {
              const lQty = Number(l?.quantity ?? 0);
              const lUnit = Number(l?.unitPrice ?? 0);
              const lTotal = Number(l?.totalPrice ?? 0);
              const lineVal =
                lQty > 0 && lTotal > 0 ? lTotal * effectiveRate : lQty > 0 && lUnit > 0 ? lUnit * lQty * effectiveRate : 0;
              return sum + (lineVal > 0 ? lineVal : 0);
            }, 0);

            for (const line of inv.detailItem) {
              const itemId = Number(line?.item?.id ?? 0);
              const qty = Number(line?.quantity ?? 0);
              const rawUnitPrice = Number(line?.unitPrice ?? 0);
              const rawTotalPrice = Number(line?.totalPrice ?? 0);
              const rawLinePrice =
                qty > 0 && rawTotalPrice > 0
                  ? (rawTotalPrice / qty) * effectiveRate
                  : rawUnitPrice * effectiveRate;

              if (itemId <= 0 || rawLinePrice <= 0) continue;

              const lineBaseTotal = qty > 0 ? rawLinePrice * qty : rawLinePrice;
              const allocatedExpenseForLine =
                allocatedExpenseTotal > 0 && allLinesBaseTotal > 0
                  ? allocatedExpenseTotal * (lineBaseTotal / allLinesBaseTotal)
                  : 0;
              const rawExpensePerLineUnit = qty > 0 ? allocatedExpenseForLine / qty : 0;
              const effectiveRawLinePrice = rawLinePrice + rawExpensePerLineUnit;

              const itemMeta = itemUnitMetaById.get(itemId);
              const unitObj = typeof line?.itemUnit === 'object' && line.itemUnit ? line.itemUnit : null;
              const unitName = String(
                unitObj?.name ?? (typeof line?.itemUnit === 'string' ? line.itemUnit : '') ?? line?.itemUnitName ?? ''
              ).trim();

              let lineRatio = Number(line?.unitRatio ?? line?.ratio ?? unitObj?.ratio ?? 0);
              if ((!Number.isFinite(lineRatio) || lineRatio <= 1) && unitName && itemMeta) {
                const mappedRatio = itemMeta.ratiosByUnitName.get(unitName.toUpperCase());
                if (mappedRatio && mappedRatio > 1) {
                  lineRatio = mappedRatio;
                }
              }
              if (!Number.isFinite(lineRatio) || lineRatio < 1) {
                lineRatio = 1;
              }

              const baseUnitPrice = effectiveRawLinePrice / lineRatio;
              const allocatedExpensePerUnit = rawExpensePerLineUnit / lineRatio;
              const list = invoicesByItemId.get(itemId) ?? [];
              list.push({
                price: baseUnitPrice,
                rawLinePrice: effectiveRawLinePrice,
                allocatedExpensePerUnit,
                lineRatio,
                unitName: unitName || itemMeta?.baseUnitName || 'Pcs',
                qty,
                invoiceNo: invNo,
                transDateIso,
                vendor: vendorName,
              });
              invoicesByItemId.set(itemId, list);
            }
          }
        }
      }

      const pendingKeys = new Set(
        (pendingReqs ?? []).map(
          (r) => `${r.product_id}|${r.invoice_no ?? ''}|${ceilHpp1(Number(r.hpp_baru))}`
        )
      );

      const prodByAccId = new Map((existingProducts ?? []).filter((p) => p.accurate_item_id).map((p) => [p.accurate_item_id!, p]));
      const prodByKode = new Map((existingProducts ?? []).map((p) => [p.kode_barang.trim().toUpperCase(), p]));
      const seenAccIds = new Set<number>();

      const newProducts: Array<Record<string, unknown>> = [];
      const hppChanges: Array<Record<string, unknown>> = [];
      const productMetaUpdates: Array<{ id: string; patch: Record<string, unknown> }> = [];
      const supplierRowsMap = new Map<
        string,
        {
          product_id: string;
          supplier_name: string;
          unit_price: number;
          invoice_no: string | null;
          invoice_date: string | null;
          notes: string;
          source: 'ACCURATE_API';
        }
      >();
      let skippedByCategory = 0;
      let unchangedCount = 0;

      // Fallback get-nearest-cost hanya untuk barang termapping dengan balanceUnitCost = 0 yang perlu Nilai Satuan
      const zeroCostMappedItems = isSupplierOnly
        ? []
        : activeItems.filter((item) => {
        if (item.suspended) return false;
        const accCatName = String(item.itemCategory?.name ?? '').trim().toUpperCase();
        if (!activeMapByAccName.has(accCatName)) return false;
        if (Number(item.balanceUnitCost ?? item.avgCost ?? item.cost ?? 0) > 0) return false;
        const existing = prodByAccId.get(item.id) ?? prodByKode.get(item.no.trim().toUpperCase());
        return !existing || Number(existing.nilai_satuan_accurate ?? 0) <= 0;
      });
      const nearestByItemNo = new Map<string, number>();
      for (let i = 0; i < Math.min(zeroCostMappedItems.length, 80); i += 8) {
        const batch = zeroCostMappedItems.slice(i, i + 8);
        const resList = await Promise.all(
          batch.map((it) =>
            acc
              .get(`/item/get-nearest-cost.do?itemNo=${encodeURIComponent(it.no.trim())}`)
              .catch(() => null)
          )
        );
        batch.forEach((it, idx) => {
          const val = Number((resList[idx] as { d?: { cost?: number } } | null)?.d?.cost ?? 0);
          if (Number.isFinite(val) && val > 0) {
            nearestByItemNo.set(it.no.trim().toUpperCase(), val);
          }
        });
      }

      for (const item of activeItems) {
        if (item.suspended) continue;
        const accCatName = String(item.itemCategory?.name ?? '').trim();
        const targetCatId = activeMapByAccName.get(accCatName.toUpperCase());
        const existing = prodByAccId.get(item.id) ?? prodByKode.get(item.no.trim().toUpperCase());
        if (!targetCatId && (!isSupplierOnly || !existing)) {
          skippedByCategory += 1;
          continue;
        }

        seenAccIds.add(item.id);
        const conv = Number(existing?.konversi_satuan ?? 1) || 1;
        const baseUnitLabel = String(item.unit1?.name ?? 'Pcs').trim();
        const rawAvgVal =
          Number(item.balanceUnitCost ?? item.avgCost ?? item.cost ?? 0) ||
          nearestByItemNo.get(item.no.trim().toUpperCase()) ||
          0;
        const rawAvgPerUnit = rawAvgVal / conv;
        const nilaiSatuanAccurate = ceilHpp1(rawAvgPerUnit);
        const avgUnitHpp = ceilHpp1(rawAvgPerUnit);
        const currentHpp = ceilHpp1(Number(existing?.hpp_beli ?? 0));

        if (existing) {
          const patch: Record<string, unknown> = {};
          if (nilaiSatuanAccurate > 0 && Math.abs(nilaiSatuanAccurate - Number(existing.nilai_satuan_accurate ?? 0)) >= 1) {
            patch.nilai_satuan_accurate = nilaiSatuanAccurate;
          }
          if (item.name && item.name.trim() && item.name.trim() !== existing.nama_produk) {
            patch.nama_produk = item.name.trim();
          }
          if (!existing.accurate_item_id) {
            patch.accurate_item_id = item.id;
          }
          if (Object.keys(patch).length > 0) {
            productMetaUpdates.push({ id: existing.id, patch });
          }
        }

        // Convert invoice candidates to per-Pcs & CEIL Rp 1, deduplicate per (vendor, rounded unitHpp), keeping newest invoice
        const rawConverted = (invoicesByItemId.get(item.id) ?? []).map((inv) => {
          const exactPerUnit = inv.price / conv;
          const expensePerUnit = inv.allocatedExpensePerUnit / conv;
          return {
            ...inv,
            exactExpensePerUnit: roundHpp2(expensePerUnit),
            exactUnitHpp: roundHpp2(exactPerUnit),
            unitHpp: ceilHpp1(exactPerUnit),
          };
        });
        rawConverted.sort((a, b) => {
          const dCmp = (b.transDateIso ?? '').localeCompare(a.transDateIso ?? '');
          if (dCmp !== 0) return dCmp;
          return b.unitHpp - a.unitHpp;
        });

        const dedupByVendorPrice = new Map<string, (typeof rawConverted)[number]>();
        for (const inv of rawConverted) {
          if (inv.unitHpp <= 0) continue;
          const k = `${inv.vendor.trim().toUpperCase()}|${inv.unitHpp}`;
          if (!dedupByVendorPrice.has(k)) {
            dedupByVendorPrice.set(k, inv);
          }
        }
        const rawInvoices = Array.from(dedupByVendorPrice.values()).sort((a, b) => b.unitHpp - a.unitHpp);
        const minInvoicePrice = rawInvoices.reduce(
          (mn, inv) => (inv.unitHpp > 0 && inv.unitHpp < mn ? inv.unitHpp : mn),
          Number.POSITIVE_INFINITY
        );

        const buildInvoiceNote = (inv: (typeof rawInvoices)[number], isSuspect: boolean): string => {
          const ceilSuffix =
            inv.exactUnitHpp !== inv.unitHpp
              ? `${formatRpLabel(inv.exactUnitHpp)} → bulat ${formatRpLabel(inv.unitHpp)}/${baseUnitLabel}`
              : `${formatRpLabel(inv.unitHpp)}/${baseUnitLabel}`;
          const expenseTag =
            inv.exactExpensePerUnit > 0
              ? ` (incl. alokasi biaya +${formatRpLabel(inv.exactExpensePerUnit)})`
              : '';
          const baseDesc =
            inv.lineRatio > 1
              ? `Faktur ${inv.qty} ${inv.unitName} (${formatRpLabel(inv.rawLinePrice)} ÷ ${inv.lineRatio}) → ${ceilSuffix}${expenseTag}`
              : `Faktur ${inv.qty} ${inv.unitName} @ ${ceilSuffix}${expenseTag}`;
          if (isSuspect) {
            const refCost = avgUnitHpp >= 50 ? avgUnitHpp : minInvoicePrice;
            return `[CEK SATUAN: ${formatRpLabel(inv.unitHpp)} jauh di atas acuan ${formatRpLabel(refCost)}] • ${baseDesc}`;
          }
          return baseDesc;
        };

        const checkSuspect = (inv: (typeof rawInvoices)[number]): boolean => {
          if (inv.lineRatio > 1) return false;
          if (avgUnitHpp >= 50 && inv.unitHpp >= avgUnitHpp * 5) return true;
          if (Number.isFinite(minInvoicePrice) && minInvoicePrice >= 50 && inv.unitHpp >= minInvoicePrice * 10) {
            return true;
          }
          return false;
        };

        // Catat harga faktur pembelian terakhir per (Produk, Supplier) untuk menu Harga Supplier
        if (existing && rawConverted.length > 0) {
          for (const inv of rawConverted) {
            const cleanVendor = inv.vendor.trim();
            if (!cleanVendor || inv.unitHpp <= 0 || checkSuspect(inv)) continue;
            const vendorKey = `${existing.id}|${cleanVendor.toUpperCase()}`;
            const prev = supplierRowsMap.get(vendorKey);
            const invDate = inv.transDateIso ?? '';
            const invNo = inv.invoiceNo ?? '';
            const prevDate = prev?.invoice_date ?? '';
            const prevNo = prev?.invoice_no ?? '';
            if (!prev || invDate > prevDate || (invDate === prevDate && invNo >= prevNo)) {
              supplierRowsMap.set(vendorKey, {
                product_id: existing.id,
                supplier_name: cleanVendor,
                unit_price: inv.unitHpp,
                invoice_no: invNo || null,
                invoice_date: invDate || null,
                notes: buildInvoiceNote(inv, false),
                source: 'ACCURATE_API',
              });
            }
          }
        }

        if (isSupplierOnly) {
          continue;
        }

        const candidateProposals: Array<{
          hpp_baru: number;
          invoice_no: string | null;
          invoice_date: string | null;
          supplier_name: string | null;
          notes: string;
          isSuspect: boolean;
        }> = [];

        if (hppSource === 'AVG_COST') {
          if (avgUnitHpp > 0) {
            candidateProposals.push({
              hpp_baru: avgUnitHpp,
              invoice_no: 'AVG-COST',
              invoice_date: null,
              supplier_name: 'Accurate Rata-Rata',
              notes: `HPP Rata-Rata (avgCost/${baseUnitLabel}) Accurate`,
              isSuspect: false,
            });
          }
        } else if (hppSource === 'INVOICE') {
          if (rawInvoices.length > 0) {
            for (const inv of rawInvoices) {
              const suspect = checkSuspect(inv);
              candidateProposals.push({
                hpp_baru: inv.unitHpp,
                invoice_no: inv.invoiceNo || null,
                invoice_date: inv.transDateIso,
                supplier_name: inv.vendor || null,
                notes: buildInvoiceNote(inv, suspect),
                isSuspect: suspect,
              });
            }
          } else if (avgUnitHpp > 0) {
            candidateProposals.push({
              hpp_baru: avgUnitHpp,
              invoice_no: 'AVG-COST',
              invoice_date: null,
              supplier_name: 'Accurate Rata-Rata',
              notes: `Fallback avgCost/${baseUnitLabel} (belum ada faktur >= cut-off)`,
              isSuspect: false,
            });
          }
        } else {
          // HIGHEST mode: gunakan seluruh faktur >= cut-off (fallback ke balanceUnitCost hanya bila belum ada faktur)
          for (const inv of rawInvoices) {
            const suspect = checkSuspect(inv);
            candidateProposals.push({
              hpp_baru: inv.unitHpp,
              invoice_no: inv.invoiceNo || null,
              invoice_date: inv.transDateIso,
              supplier_name: inv.vendor || null,
              notes: buildInvoiceNote(inv, suspect),
              isSuspect: suspect,
            });
          }
          if (rawInvoices.length === 0 && avgUnitHpp > 0) {
            candidateProposals.push({
              hpp_baru: avgUnitHpp,
              invoice_no: 'AVG-COST',
              invoice_date: null,
              supplier_name: 'Accurate Rata-Rata',
              notes: `Pembanding Nilai Satuan (balanceUnitCost/${baseUnitLabel}) Accurate`,
              isSuspect: false,
            });
          }
        }

        const normalCandidates = candidateProposals.filter((c) => !c.isSuspect);
        const poolForMax = normalCandidates.length > 0 ? normalCandidates : candidateProposals;
        const recommendedMaxHpp = poolForMax.reduce((mx, c) => Math.max(mx, c.hpp_baru), 0);

        if (!existing) {
          // Insert new products at hpp_beli = 0 in apply_sync so every HPP is reviewed in Approval Harga first
          newProducts.push({
            accurate_item_id: item.id,
            accurate_category_name: accCatName,
            kode_barang: item.no.trim(),
            nama_produk: item.name.trim(),
            category_id: targetCatId,
            satuan: baseUnitLabel || 'Pcs',
            hpp_beli: recommendedMaxHpp,
            nilai_satuan_accurate: nilaiSatuanAccurate,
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
              !pendingKeys.has(`${existing.id}|${cp.invoice_no ?? ''}|${ceilHpp1(cp.hpp_baru)}`)
          );
          if (validChanges.length > 0 && Math.abs(recommendedMaxHpp - currentHpp) >= 1) {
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

      // Simpan / perbarui matriks harga terakhir per (Produk, Supplier) dari faktur >= cutoffDate
      const supplierRows = Array.from(supplierRowsMap.values());
      let supplierUpsertedCount = 0;
      for (let i = 0; i < supplierRows.length; i += 400) {
        const chunk = supplierRows.slice(i, i + 400);
        const { data: supRes, error: supErr } = await adminClient.rpc('upsert_product_supplier_prices', {
          p_rows: chunk,
        });
        if (supErr) {
          console.error('upsert_product_supplier_prices error:', supErr.message);
          if (isSupplierOnly) {
            return jsonResponse(500, { error: supErr.message });
          }
        } else {
          supplierUpsertedCount += Number((supRes as { upserted_count?: number } | null)?.upserted_count ?? 0);
        }
      }

      if (isSupplierOnly) {
        return jsonResponse(200, {
          success: true,
          dbName: acc.dbName,
          cutoffDate: cutoffIso,
          invoicesScannedCount,
          failedInvoiceDetailsCount,
          upsertedCount: supplierUpsertedCount,
          matchedProductCount: new Set(supplierRows.map((r) => r.product_id)).size,
          supplierCount: new Set(supplierRows.map((r) => r.supplier_name.toUpperCase())).size,
        });
      }

      // Perbarui nilai_satuan_accurate & nama_produk terbaru dari Barang & Jasa Accurate (tanpa mengubah HPP jual)
      for (let i = 0; i < productMetaUpdates.length; i += 10) {
        const chunk = productMetaUpdates.slice(i, i + 10);
        await Promise.all(
          chunk.map((u) => adminClient.from('products').update(u.patch).eq('id', u.id))
        );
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
        invoicesScannedCount,
        failedInvoiceDetailsCount,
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
          nilai_satuan_accurate: Math.max(0, Number(np.nilai_satuan_accurate ?? 0)),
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
            requested_by: callerUserId,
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

    if (action === 'sync_stocks') {
      const { data: dbProducts, error: prodErr } = await adminClient
        .from('products')
        .select('id, kode_barang, konversi_satuan, accurate_item_id, is_active')
        .eq('is_active', true);
      if (prodErr) return jsonResponse(400, { error: prodErr.message });

      const pullWarehouseStockMap = async (warehouseName: string): Promise<Map<number, { qty: number; byNo: Map<string, number> }>> => {
        const byId = new Map<number, number>();
        const byNo = new Map<string, number>();
        let page = 1;
        while (page <= 30) {
          const res = await acc.get(
            `/item/list-stock.do?warehouseName=${encodeURIComponent(warehouseName)}&sp.page=${page}&sp.pageSize=100`
          );
          const rows = (res.d ?? []) as Array<{ id?: number; no?: string; quantity?: number }>;
          if (rows.length === 0) break;
          for (const r of rows) {
            const q = Number(r.quantity ?? 0);
            if (r.id) byId.set(Number(r.id), Number.isFinite(q) ? q : 0);
            if (r.no) byNo.set(String(r.no).trim().toUpperCase(), Number.isFinite(q) ? q : 0);
          }
          const pageCount = Number((res.sp as { pageCount?: number } | undefined)?.pageCount ?? 1);
          if (page >= pageCount) break;
          page += 1;
        }
        return new Map([[0, { qty: 0, byNo }], ...Array.from(byId.entries()).map(([id, qty]) => [id, { qty, byNo }] as const)]);
      };

      const fetchStockForWh = async (whName: string) => {
        const byId = new Map<number, number>();
        const byNo = new Map<string, number>();
        let page = 1;
        while (page <= 30) {
          const res = await acc.get(
            `/item/list-stock.do?warehouseName=${encodeURIComponent(whName)}&sp.page=${page}&sp.pageSize=100`
          );
          const rows = (res.d ?? []) as Array<{ id?: number; no?: string; quantity?: number }>;
          if (rows.length === 0) break;
          for (const r of rows) {
            const q = Number(r.quantity ?? 0);
            const cleanQ = Number.isFinite(q) ? q : 0;
            if (r.id) byId.set(Number(r.id), cleanQ);
            if (r.no) byNo.set(String(r.no).trim().toUpperCase(), cleanQ);
          }
          const pageCount = Number((res.sp as { pageCount?: number } | undefined)?.pageCount ?? 1);
          if (page >= pageCount) break;
          page += 1;
        }
        return { byId, byNo };
      };

      const fetchAvailableItems = async () => {
        const byId = new Map<number, { quantity: number; availableToSell: number }>();
        const byNo = new Map<string, { quantity: number; availableToSell: number }>();
        let page = 1;
        while (page <= 30) {
          const res = await acc.get(
            `/item/list.do?fields=id,no,quantity,availableToSell&filter.suspended=false&filter.itemType=INVENTORY&sp.page=${page}&sp.pageSize=100`
          );
          const rows = (res.d ?? []) as Array<{ id?: number; no?: string; quantity?: number; availableToSell?: number }>;
          if (rows.length === 0) break;
          for (const r of rows) {
            const obj = {
              quantity: Number(r.quantity ?? 0) || 0,
              availableToSell: Number(r.availableToSell ?? r.quantity ?? 0) || 0,
            };
            if (r.id) byId.set(Number(r.id), obj);
            if (r.no) byNo.set(String(r.no).trim().toUpperCase(), obj);
          }
          const pageCount = Number((res.sp as { pageCount?: number } | undefined)?.pageCount ?? 1);
          if (page >= pageCount) break;
          page += 1;
        }
        return { byId, byNo };
      };

      // Avoid unused helper warning
      void pullWarehouseStockMap;

      const [jogjaMap, smgMap, transitMap, availMap] = await Promise.all([
        fetchStockForWh('Gudang Yogyakarta'),
        fetchStockForWh('Gudang Semarang'),
        fetchStockForWh('Transit (AOL System)').catch(() => ({ byId: new Map<number, number>(), byNo: new Map<string, number>() })),
        fetchAvailableItems(),
      ]);

      const rowsToUpsert: Array<Record<string, unknown>> = [];
      for (const p of dbProducts ?? []) {
        const accId = Number(p.accurate_item_id ?? 0);
        const kodeKey = String(p.kode_barang ?? '').trim().toUpperCase();
        const conv = Number(p.konversi_satuan ?? 1) || 1;

        const jQty = (accId > 0 ? jogjaMap.byId.get(accId) : undefined) ?? jogjaMap.byNo.get(kodeKey);
        const sQty = (accId > 0 ? smgMap.byId.get(accId) : undefined) ?? smgMap.byNo.get(kodeKey);
        const tQty = (accId > 0 ? transitMap.byId.get(accId) : undefined) ?? transitMap.byNo.get(kodeKey) ?? 0;
        const av = (accId > 0 ? availMap.byId.get(accId) : undefined) ?? availMap.byNo.get(kodeKey);

        if (jQty === undefined && sQty === undefined && !av) continue;

        const jogjaStock = roundHpp2((jQty ?? 0) * conv);
        const smgStock = roundHpp2((sQty ?? 0) * conv);
        const transitStock = roundHpp2(tQty * conv);
        const totalStock = roundHpp2(jogjaStock + smgStock);
        const availableToSell = roundHpp2((av?.availableToSell ?? 0) > 0 ? (av!.availableToSell * conv) : totalStock);

        rowsToUpsert.push({
          product_id: p.id,
          jogja_stock: jogjaStock,
          semarang_stock: smgStock,
          transit_stock: transitStock,
          total_stock: totalStock,
          available_to_sell: availableToSell,
        });
      }

      let upsertedCount = 0;
      for (let i = 0; i < rowsToUpsert.length; i += 400) {
        const chunk = rowsToUpsert.slice(i, i + 400);
        const { data: rpcRes, error: rpcErr } = await adminClient.rpc('upsert_product_warehouse_stocks', {
          p_rows: chunk,
        });
        if (rpcErr) return jsonResponse(400, { error: rpcErr.message });
        upsertedCount += Number((rpcRes as { upserted_count?: number } | null)?.upserted_count ?? 0);
      }

      return jsonResponse(200, {
        success: true,
        dbName: acc.dbName,
        upsertedCount,
        totalProducts: (dbProducts ?? []).length,
      });
    }

    if (action === 'list_delivery_orders') {
      const { data: settingsRow } = await adminClient
        .from('purchasing_settings')
        .select('analysis_months')
        .eq('id', 1)
        .maybeSingle();

      const reqMonths = Number(payload.months ?? settingsRow?.analysis_months ?? 6);
      const months = [3, 5, 6, 12].includes(reqMonths) ? reqMonths : 6;

      // Build N full closed calendar months ending last closed month (Jakarta TZ)
      const MONTH_NAMES_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Ags', 'Sep', 'Okt', 'Nov', 'Des'];
      const todayIso = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
      const [curYear, curMonth] = todayIso.split('-').map((x) => Number(x));
      let endYear = curYear;
      let endMonth = curMonth - 1;
      if (endMonth <= 0) {
        endMonth = 12;
        endYear -= 1;
      }

      const monthBuckets: Array<{ key: string; label: string; startIso: string; endIso: string }> = [];
      for (let i = months - 1; i >= 0; i -= 1) {
        let m = endMonth - i;
        let y = endYear;
        while (m <= 0) {
          m += 12;
          y -= 1;
        }
        const mm = String(m).padStart(2, '0');
        const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
        monthBuckets.push({
          key: `${y}-${mm}`,
          label: `${MONTH_NAMES_ID[m - 1]} ${y}`,
          startIso: `${y}-${mm}-01`,
          endIso: `${y}-${mm}-${String(lastDay).padStart(2, '0')}`,
        });
      }

      const startIso = monthBuckets[0].startIso;
      const endIso = monthBuckets[monthBuckets.length - 1].endIso;
      const startFmt = formatAccurateDate(startIso);

      const deliveryOrders: Array<{ id: number; monthKey: string }> = [];
      let dp = 1;
      while (dp <= 50) {
        const res = await acc.get(
          `/delivery-order/list.do?fields=id,number,transDate&filter.transDate.op=GREATER_EQUAL_THAN&filter.transDate.val=${encodeURIComponent(startFmt)}&sp.sort=transDate|desc&sp.page=${dp}&sp.pageSize=100`
        );
        const rows = (res.d ?? []) as Array<{ id?: number; transDate?: string }>;
        if (rows.length === 0) break;
        let hitBefore = false;
        for (const r of rows) {
          const iso = parseAccurateDateToIso(r.transDate);
          if (!iso) continue;
          if (iso < startIso) {
            hitBefore = true;
            continue;
          }
          if (iso > endIso) continue;
          if (r.id) {
            deliveryOrders.push({ id: Number(r.id), monthKey: iso.slice(0, 7) });
          }
        }
        if (hitBefore) break;
        const pageCount = Number((res.sp as { pageCount?: number } | undefined)?.pageCount ?? 1);
        if (dp >= pageCount) break;
        dp += 1;
      }

      // Preload non-base item unit ratios once (only items with ratio2..5 > 1) so scan batches avoid extra calls
      const unitRatios: Record<string, Record<string, number>> = {};
      let ip = 1;
      while (ip <= 20) {
        const iRes = await acc
          .get(
            `/item/list.do?fields=id,unit2,ratio2,unit3,ratio3,unit4,ratio4,unit5,ratio5&filter.itemType=INVENTORY&sp.page=${ip}&sp.pageSize=100`
          )
          .catch(() => null);
        const rows = ((iRes as { d?: Array<Record<string, unknown>> } | null)?.d ?? []);
        if (rows.length === 0) break;
        for (const it of rows) {
          const id = Number(it.id ?? 0);
          if (!id) continue;
          const rObj: Record<string, number> = {};
          const pairs: Array<[unknown, unknown]> = [
            [(it.unit2 as { name?: string } | undefined)?.name, it.ratio2],
            [(it.unit3 as { name?: string } | undefined)?.name, it.ratio3],
            [(it.unit4 as { name?: string } | undefined)?.name, it.ratio4],
            [(it.unit5 as { name?: string } | undefined)?.name, it.ratio5],
          ];
          for (const [uObj, ratioRaw] of pairs) {
            const uName = String(uObj ?? '').trim().toUpperCase();
            const ratioVal = Number(ratioRaw ?? 0);
            if (uName && Number.isFinite(ratioVal) && ratioVal > 1) {
              rObj[uName] = ratioVal;
            }
          }
          if (Object.keys(rObj).length > 0) {
            unitRatios[String(id)] = rObj;
          }
        }
        const pc = Number(((iRes as { sp?: { pageCount?: number } } | null)?.sp)?.pageCount ?? 1);
        if (ip >= pc) break;
        ip += 1;
      }

      return jsonResponse(200, {
        success: true,
        dbName: acc.dbName,
        apiHost: acc.host,
        months,
        startIso,
        endIso,
        monthBuckets,
        unitRatios,
        deliveryOrders,
      });
    }

    if (action === 'scan_delivery_batch') {
      const orders = (Array.isArray(payload.orders) ? payload.orders : []) as Array<{
        id?: number;
        monthKey?: string;
      }>;

      const unitRatiosByItemId = new Map<number, Map<string, number>>();
      const passedRatios =
        payload.unitRatios && typeof payload.unitRatios === 'object'
          ? (payload.unitRatios as Record<string, Record<string, number>>)
          : null;

      if (passedRatios) {
        for (const [idStr, uMap] of Object.entries(passedRatios)) {
          const inner = new Map<string, number>();
          for (const [uName, ratioVal] of Object.entries(uMap)) {
            inner.set(uName, Number(ratioVal));
          }
          unitRatiosByItemId.set(Number(idStr), inner);
        }
      } else {
        let ip = 1;
        while (ip <= 20) {
          const iRes = await acc
            .get(
              `/item/list.do?fields=id,unit1,unit2,ratio2,unit3,ratio3,unit4,ratio4,unit5,ratio5&filter.itemType=INVENTORY&sp.page=${ip}&sp.pageSize=100`
            )
            .catch(() => null);
          const rows = ((iRes as { d?: Array<Record<string, unknown>> } | null)?.d ?? []);
          if (rows.length === 0) break;
          for (const it of rows) {
            const id = Number(it.id ?? 0);
            if (!id) continue;
            const rMap = new Map<string, number>();
            const pairs: Array<[unknown, unknown]> = [
              [(it.unit1 as { name?: string } | undefined)?.name, 1],
              [(it.unit2 as { name?: string } | undefined)?.name, it.ratio2],
              [(it.unit3 as { name?: string } | undefined)?.name, it.ratio3],
              [(it.unit4 as { name?: string } | undefined)?.name, it.ratio4],
              [(it.unit5 as { name?: string } | undefined)?.name, it.ratio5],
            ];
            for (const [uObj, ratioRaw] of pairs) {
              const uName = String(uObj ?? '').trim().toUpperCase();
              const ratioVal = Number(ratioRaw ?? 1);
              if (uName && Number.isFinite(ratioVal) && ratioVal > 0) {
                rMap.set(uName, ratioVal);
              }
            }
            unitRatiosByItemId.set(id, rMap);
          }
          const pc = Number(((iRes as { sp?: { pageCount?: number } } | null)?.sp)?.pageCount ?? 1);
          if (ip >= pc) break;
          ip += 1;
        }
      }

      const salesByKode: Record<
        string,
        Record<string, { total: number; jogja: number; semarang: number }>
      > = {};

      for (let i = 0; i < orders.length; i += 6) {
        const chunk = orders.slice(i, i + 6);
        const details = await Promise.all(
          chunk.map((o) =>
            o.id ? acc.get(`/delivery-order/detail.do?id=${o.id}`).catch(() => null) : Promise.resolve(null)
          )
        );
        details.forEach((detRes, idx) => {
          const monthKey = String(chunk[idx]?.monthKey ?? '');
          const doc = (detRes as { d?: Record<string, unknown> } | null)?.d;
          if (!doc || !monthKey) return;
          const appStatus = String(doc.approvalStatus ?? '').toUpperCase();
          if (doc.void === true || appStatus === 'REJECTED') return;

          const headerWh = String((doc.warehouse as { name?: string } | undefined)?.name ?? '').toUpperCase();
          const lines = (doc.detailItem ?? []) as Array<Record<string, unknown>>;

          for (const line of lines) {
            const itemObj = (line.item ?? {}) as { id?: number; no?: string };
            const kodeKey = String(itemObj.no ?? '').trim().toUpperCase();
            const itemId = Number(itemObj.id ?? 0);
            const rawQty = Number(line.quantity ?? 0) || 0;
            if (!kodeKey || rawQty <= 0) continue;

            const unitObj = typeof line.itemUnit === 'object' && line.itemUnit ? (line.itemUnit as { name?: string; ratio?: number }) : null;
            const unitName = String(
              unitObj?.name ?? (typeof line.itemUnit === 'string' ? line.itemUnit : '') ?? line.itemUnitName ?? ''
            )
              .trim()
              .toUpperCase();

            let lineRatio = Number(line.unitRatio ?? line.ratio ?? unitObj?.ratio ?? 0);
            if ((!Number.isFinite(lineRatio) || lineRatio <= 1) && itemId > 0 && unitName) {
              const mapped = unitRatiosByItemId.get(itemId)?.get(unitName);
              if (mapped && mapped > 1) lineRatio = mapped;
            }
            if (!Number.isFinite(lineRatio) || lineRatio < 1) lineRatio = 1;

            const qtyBase = rawQty * lineRatio;
            const lineWh = String((line.warehouse as { name?: string } | undefined)?.name ?? headerWh).toUpperCase();
            const isJogja = lineWh.includes('YOGYA') || lineWh.includes('JOGJA');
            const isSmg = lineWh.includes('SEMARANG');

            if (!salesByKode[kodeKey]) salesByKode[kodeKey] = {};
            const bucket = salesByKode[kodeKey][monthKey] ?? { total: 0, jogja: 0, semarang: 0 };
            bucket.total += qtyBase;
            if (isJogja) bucket.jogja += qtyBase;
            else if (isSmg) bucket.semarang += qtyBase;
            salesByKode[kodeKey][monthKey] = bucket;
          }
        });
      }

      return jsonResponse(200, {
        success: true,
        salesByKode,
      });
    }

    if (action === 'save_delivery_analytics') {
      const [{ data: settingsRow }, { data: dbProducts, error: prodErr }] = await Promise.all([
        adminClient.from('purchasing_settings').select('*').eq('id', 1).maybeSingle(),
        adminClient
          .from('products')
          .select('id, kode_barang, konversi_satuan, categories(name)')
          .eq('is_active', true)
          .order('kode_barang'),
      ]);

      if (prodErr) return jsonResponse(400, { error: prodErr.message });

      const reqMonths = Number(payload.months ?? settingsRow?.analysis_months ?? 6);
      const months = [3, 5, 6, 12].includes(reqMonths) ? reqMonths : 6;
      const monthBuckets = (Array.isArray(payload.monthBuckets) ? payload.monthBuckets : []) as Array<{
        key: string;
        label: string;
      }>;
      const lastBucket = monthBuckets.length > 0 ? monthBuckets[monthBuckets.length - 1] : null;
      const startIso = String(payload.startIso ?? '');
      const endIso = String(payload.endIso ?? '');
      const salesByKode = (payload.salesByKode && typeof payload.salesByKode === 'object'
        ? payload.salesByKode
        : {}) as Record<string, Record<string, { total: number; jogja: number; semarang: number }>>;

      const superFastMin = Number(settingsRow?.super_fast_monthly_min ?? 70000);
      const fastMin = Number(settingsRow?.fast_monthly_min ?? 30000);
      const mediumMin = Number(settingsRow?.medium_monthly_min ?? 20000);
      const slowRutinMin = Math.max(1, Number(settingsRow?.slow_rutin_min_months ?? 4));
      const bufferDays = Math.max(1, Number(settingsRow?.target_buffer_days ?? 15));
      const bufferMode = String(settingsRow?.buffer_mode ?? 'TIERED');
      const minStockBasis = String(settingsRow?.min_stock_basis ?? 'MAX_AVG_LAST');
      const applyUnlocked = String(settingsRow?.apply_mode ?? 'OPTIONAL') === 'AUTO_UNLOCKED';

      const roundStep = (val: number) => {
        if (val <= 0) return 0;
        const step = val >= 2000 ? 500 : 100;
        return Math.ceil(val / step) * step;
      };

      const pickRate = (avgR: number, lastR: number) => {
        if (minStockBasis === 'AVG_ONLY') return avgR;
        if (minStockBasis === 'BLENDED') return lastR > avgR ? (avgR + lastR) / 2 : avgR;
        return Math.max(avgR, lastR);
      };

      const resolveEffectiveBuffer = (moveType: string, isPrinting: boolean) => {
        if (isPrinting || ['DEAD_STOCK', 'SLOW_SEASONAL', 'SLOW_RARE'].includes(moveType)) {
          return 0;
        }
        if (bufferMode === 'UNIFORM') return bufferDays;
        if (moveType === 'SUPER_FAST') return Math.max(bufferDays, 21);
        if (moveType === 'FAST') return bufferDays;
        if (moveType === 'MEDIUM') return Math.max(7, Math.min(bufferDays, 14));
        if (moveType === 'SLOW_MONTHLY') return Math.max(7, Math.round(bufferDays * 0.67));
        return 0;
      };

      const analyticsRows: Array<Record<string, unknown>> = [];
      for (const p of dbProducts ?? []) {
        const kodeKey = String(p.kode_barang ?? '').trim().toUpperCase();
        const conv = Number(p.konversi_satuan ?? 1) || 1;
        const catObj = (p as unknown as { categories?: { name?: string } | null }).categories;
        const isPrinting = String(catObj?.name ?? '').toUpperCase().includes('PRINTING');
        const prodMap = salesByKode[kodeKey] ?? {};

        let netOutPeriod = 0;
        let jogjaPeriod = 0;
        let smgPeriod = 0;
        let activeMonths = 0;
        let daysSinceLastOut: number | null = null;

        monthBuckets.forEach((b, idx) => {
          const entry = prodMap[b.key];
          const mTotal = roundHpp2((Number(entry?.total ?? 0) || 0) * conv);
          const mJgj = roundHpp2((Number(entry?.jogja ?? 0) || 0) * conv);
          const mSmg = roundHpp2((Number(entry?.semarang ?? 0) || 0) * conv);
          netOutPeriod += mTotal;
          jogjaPeriod += mJgj;
          smgPeriod += mSmg;
          if (mTotal > 0) {
            activeMonths += 1;
            const monthsFromEnd = monthBuckets.length - 1 - idx;
            daysSinceLastOut = monthsFromEnd === 0 ? 1 : monthsFromEnd * 30;
          }
        });

        if (daysSinceLastOut === null) {
          daysSinceLastOut = months * 30;
        }

        const lastEntry = lastBucket ? prodMap[lastBucket.key] : undefined;
        const lastMonthOut = roundHpp2((Number(lastEntry?.total ?? 0) || 0) * conv);
        const lastMonthJogjaOut = roundHpp2((Number(lastEntry?.jogja ?? 0) || 0) * conv);
        const lastMonthSmgOut = roundHpp2((Number(lastEntry?.semarang ?? 0) || 0) * conv);

        const avgMonthlyOut = roundHpp2(netOutPeriod / months);
        const jogjaOutMonthly = roundHpp2(jogjaPeriod / months);
        const semarangOutMonthly = roundHpp2(smgPeriod / months);
        const maxRate = Math.max(avgMonthlyOut, lastMonthOut);

        let recMove = 'DEAD_STOCK';
        if (netOutPeriod <= 0 && avgMonthlyOut <= 0 && lastMonthOut <= 0) {
          recMove = 'DEAD_STOCK';
        } else if (maxRate >= superFastMin) {
          recMove = 'SUPER_FAST';
        } else if (maxRate >= fastMin) {
          recMove = 'FAST';
        } else if (maxRate >= mediumMin) {
          recMove = 'MEDIUM';
        } else if (activeMonths >= slowRutinMin) {
          recMove = 'SLOW_MONTHLY';
        } else if (activeMonths >= 2) {
          recMove = 'SLOW_SEASONAL';
        } else if (activeMonths >= 1) {
          recMove = 'SLOW_RARE';
        } else {
          recMove = 'DEAD_STOCK';
        }

        const effBuf = resolveEffectiveBuffer(recMove, isPrinting);
        const recJogjaMin =
          effBuf <= 0
            ? 0
            : roundStep((pickRate(jogjaOutMonthly, lastMonthJogjaOut) / 30) * effBuf);
        const recSmgMin =
          effBuf <= 0
            ? 0
            : roundStep((pickRate(semarangOutMonthly, lastMonthSmgOut) / 30) * effBuf);

        analyticsRows.push({
          product_id: p.id,
          period_months: months,
          period_start_date: startIso || null,
          period_end_date: endIso || null,
          qty_in_period: 0,
          qty_out_raw_period: roundHpp2(netOutPeriod),
          transfer_out_period: 0,
          net_out_period: roundHpp2(netOutPeriod),
          avg_monthly_out: avgMonthlyOut,
          last_month_out: lastMonthOut,
          last_month_jogja_out: lastMonthJogjaOut,
          last_month_semarang_out: lastMonthSmgOut,
          last_month_label: lastBucket?.label ?? null,
          max_avg_or_last_out: roundHpp2(maxRate),
          jogja_out_monthly: jogjaOutMonthly,
          semarang_out_monthly: semarangOutMonthly,
          active_months_count: activeMonths,
          days_since_last_out: daysSinceLastOut,
          recommended_move_type: recMove,
          recommended_jogja_min: recJogjaMin,
          recommended_semarang_min: recSmgMin,
        });
      }

      let upsertedCount = 0;
      for (let i = 0; i < analyticsRows.length; i += 300) {
        const chunk = analyticsRows.slice(i, i + 300);
        const { data: rpcRes, error: rpcErr } = await adminClient.rpc(
          'upsert_product_movement_analytics',
          {
            p_rows: chunk,
            p_apply_unlocked: applyUnlocked,
          }
        );
        if (rpcErr) return jsonResponse(400, { error: rpcErr.message });
        upsertedCount += Number((rpcRes as { upserted_count?: number } | null)?.upserted_count ?? 0);
      }

      return jsonResponse(200, {
        success: true,
        dbName: acc.dbName,
        months,
        totalProducts: (dbProducts ?? []).length,
        upsertedCount,
      });
    }

    if (action === 'sync_stock_analytics') {
      const offset = Math.max(0, Number(payload.offset ?? 0) || 0);
      const limit = Math.min(60, Math.max(10, Number(payload.limit ?? 35) || 35));

      const [{ data: settingsRow }, { data: dbProducts, error: prodErr }] = await Promise.all([
        adminClient.from('purchasing_settings').select('*').eq('id', 1).maybeSingle(),
        adminClient
          .from('products')
          .select('id, kode_barang, konversi_satuan, accurate_item_id')
          .eq('is_active', true)
          .order('kode_barang'),
      ]);

      if (prodErr) return jsonResponse(400, { error: prodErr.message });

      const months = [3, 6, 12].includes(Number(payload.months ?? settingsRow?.analysis_months))
        ? Number(payload.months ?? settingsRow?.analysis_months)
        : 6;
      const superFastMin = Number(settingsRow?.super_fast_monthly_min ?? 70000);
      const fastMin = Number(settingsRow?.fast_monthly_min ?? 20000);
      const deadDays = Number(settingsRow?.dead_stock_days ?? 90);
      const bufferDays = Number(settingsRow?.target_buffer_days ?? 15);
      const applyUnlocked = String(settingsRow?.apply_mode ?? 'OPTIONAL') === 'AUTO_UNLOCKED';

      const endIso = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
      const endMs = Date.parse(`${endIso}T00:00:00Z`);
      const dayMs = 86_400_000;
      const startMs = endMs - (months * 30 - 1) * dayMs;
      const startIso = new Date(startMs).toISOString().slice(0, 10);

      // Build monthly windows (30 days each <= 90-day Accurate cap) and 85-day Jogja windows
      const monthWindows: Array<{ fromFmt: string; toFmt: string; daysAgoEnd: number }> = [];
      for (let m = 0; m < months; m += 1) {
        const wEndMs = endMs - m * 30 * dayMs;
        const wStartMs = Math.max(startMs, wEndMs - 29 * dayMs);
        monthWindows.push({
          fromFmt: formatAccurateDate(new Date(wStartMs).toISOString().slice(0, 10)),
          toFmt: formatAccurateDate(new Date(wEndMs).toISOString().slice(0, 10)),
          daysAgoEnd: m * 30,
        });
      }

      const jogjaWindows: Array<{ fromFmt: string; toFmt: string }> = [];
      let curS = startMs;
      while (curS <= endMs) {
        const curE = Math.min(endMs, curS + 84 * dayMs);
        jogjaWindows.push({
          fromFmt: formatAccurateDate(new Date(curS).toISOString().slice(0, 10)),
          toFmt: formatAccurateDate(new Date(curE).toISOString().slice(0, 10)),
        });
        curS = curE + dayMs;
      }

      // Compute or reuse inter-warehouse transfers so transfer-out is not double-counted as customer demand
      let transferByItemNo: Record<string, { total: number; jogja: number }> =
        (payload.transferMap && typeof payload.transferMap === 'object'
          ? (payload.transferMap as Record<string, { total: number; jogja: number }>)
          : null) ?? {};

      if (offset === 0 && !payload.transferMap) {
        transferByItemNo = {};
        const startFmt = formatAccurateDate(startIso);
        const transferIds: number[] = [];
        let tp = 1;
        while (tp <= 10) {
          const tList = await acc
            .get(
              `/item-transfer/list.do?fields=id,transDate,warehouse&filter.transDate.op=GREATER_EQUAL_THAN&filter.transDate.val=${encodeURIComponent(startFmt)}&sp.sort=transDate|desc&sp.page=${tp}&sp.pageSize=100`
            )
            .catch(() => null);
          const rows = ((tList as { d?: Array<{ id?: number; transDate?: string }> } | null)?.d ?? []);
          if (rows.length === 0) break;
          let hitOld = false;
          for (const r of rows) {
            const iso = parseAccurateDateToIso(r.transDate);
            if (iso && iso < startIso) {
              hitOld = true;
              continue;
            }
            if (r.id) transferIds.push(Number(r.id));
          }
          if (hitOld) break;
          const pc = Number(((tList as { sp?: { pageCount?: number } } | null)?.sp)?.pageCount ?? 1);
          if (tp >= pc) break;
          tp += 1;
        }

        for (let i = 0; i < transferIds.length; i += 6) {
          const batch = transferIds.slice(i, i + 6);
          const dets = await Promise.all(
            batch.map((id) => acc.get(`/item-transfer/detail.do?id=${id}`).catch(() => null))
          );
          for (const det of dets) {
            const doc = (det as { d?: Record<string, unknown> } | null)?.d;
            if (!doc) continue;
            const fromWh = String((doc.warehouse as { name?: string } | undefined)?.name ?? '').toUpperCase();
            const isFromJogja = fromWh.includes('YOGYA') || fromWh.includes('JOGJA');
            const lines = (doc.detailItem ?? []) as Array<Record<string, unknown>>;
            for (const line of lines) {
              const itemNo = String((line.item as { no?: string } | undefined)?.no ?? '').trim().toUpperCase();
              const qty = Number(line.quantity ?? 0) || 0;
              if (!itemNo || qty <= 0) continue;
              const prev = transferByItemNo[itemNo] ?? { total: 0, jogja: 0 };
              prev.total += qty;
              if (isFromJogja) prev.jogja += qty;
              transferByItemNo[itemNo] = prev;
            }
          }
        }
      }

      const allActive = dbProducts ?? [];
      const slice = allActive.slice(offset, offset + limit);
      const analyticsRows: Array<Record<string, unknown>> = [];

      for (let i = 0; i < slice.length; i += 4) {
        const batch = slice.slice(i, i + 4);
        const computedList = await Promise.all(
          batch.map(async (p) => {
            const kodeKey = String(p.kode_barang ?? '').trim().toUpperCase();
            const conv = Number(p.konversi_satuan ?? 1) || 1;
            const encNo = encodeURIComponent(String(p.kode_barang ?? '').trim());

            const [monthResults, jogjaResults] = await Promise.all([
              Promise.all(
                monthWindows.map((w) =>
                  acc
                    .get(`/report/stock-mutation-summary.do?itemNo=${encNo}&filter.fromDate=${encodeURIComponent(w.fromFmt)}&filter.toDate=${encodeURIComponent(w.toFmt)}`)
                    .catch(() => null)
                )
              ),
              Promise.all(
                jogjaWindows.map((w) =>
                  acc
                    .get(`/report/stock-mutation-summary.do?itemNo=${encNo}&warehouseName=${encodeURIComponent('Gudang Yogyakarta')}&filter.fromDate=${encodeURIComponent(w.fromFmt)}&filter.toDate=${encodeURIComponent(w.toFmt)}`)
                    .catch(() => null)
                )
              ),
            ]);

            let qtyIn = 0;
            let qtyOutRaw = 0;
            let activeMonths = 0;
            let daysSinceLastOut: number | null = null;

            monthResults.forEach((res, idx) => {
              const row = ((res as { d?: Array<Record<string, unknown>> } | null)?.d ?? [])[0];
              const mIn = (Number(row?.quantityIn ?? 0) || 0) / conv;
              const mOut = (Number(row?.quantityOut ?? 0) || 0) / conv;
              qtyIn += mIn;
              qtyOutRaw += mOut;
              if (mOut > 0) {
                activeMonths += 1;
                if (daysSinceLastOut === null) {
                  daysSinceLastOut = idx === 0 ? 1 : idx * 30;
                }
              }
            });

            if (daysSinceLastOut === null) {
              daysSinceLastOut = months * 30;
            }

            let jogjaOutRaw = 0;
            for (const res of jogjaResults) {
              const row = ((res as { d?: Array<Record<string, unknown>> } | null)?.d ?? [])[0];
              jogjaOutRaw += (Number(row?.quantityOut ?? 0) || 0) / conv;
            }

            const trMeta = transferByItemNo[kodeKey] ?? { total: 0, jogja: 0 };
            const transferOut = roundHpp2(trMeta.total / conv);
            const jogjaTransferOut = roundHpp2(trMeta.jogja / conv);

            const netOutPeriod = Math.max(0, roundHpp2(qtyOutRaw - transferOut));
            const jogjaNetOut = Math.max(0, roundHpp2(jogjaOutRaw - jogjaTransferOut));
            const smgNetOut = Math.max(0, roundHpp2(netOutPeriod - jogjaNetOut));

            const avgMonthlyOut = roundHpp2(netOutPeriod / months);
            const jogjaOutMonthly = roundHpp2(jogjaNetOut / months);
            const semarangOutMonthly = roundHpp2(smgNetOut / months);

            let recMove = 'SLOW_MONTHLY';
            if (avgMonthlyOut <= 0 || daysSinceLastOut > deadDays) {
              recMove = 'DEAD_STOCK';
            } else if (avgMonthlyOut >= superFastMin && activeMonths >= Math.min(4, months)) {
              recMove = 'SUPER_FAST';
            } else if (avgMonthlyOut >= fastMin && activeMonths >= Math.min(3, months)) {
              recMove = 'FAST';
            } else {
              recMove = 'SLOW_MONTHLY';
            }

            const roundStep = (val: number) => {
              if (val <= 0) return 0;
              const step = val >= 2000 ? 500 : 100;
              return Math.ceil(val / step) * step;
            };

            const recJogjaMin = recMove === 'DEAD_STOCK' ? 0 : roundStep((jogjaOutMonthly / 30) * bufferDays);
            const recSmgMin = recMove === 'DEAD_STOCK' ? 0 : roundStep((semarangOutMonthly / 30) * bufferDays);

            return {
              product_id: p.id,
              period_months: months,
              period_start_date: startIso,
              period_end_date: endIso,
              qty_in_period: roundHpp2(qtyIn),
              qty_out_raw_period: roundHpp2(qtyOutRaw),
              transfer_out_period: transferOut,
              net_out_period: netOutPeriod,
              avg_monthly_out: avgMonthlyOut,
              jogja_out_monthly: jogjaOutMonthly,
              semarang_out_monthly: semarangOutMonthly,
              active_months_count: activeMonths,
              days_since_last_out: daysSinceLastOut,
              recommended_move_type: recMove,
              recommended_jogja_min: recJogjaMin,
              recommended_semarang_min: recSmgMin,
            };
          })
        );
        analyticsRows.push(...computedList);
      }

      let upsertedCount = 0;
      if (analyticsRows.length > 0) {
        const { data: rpcRes, error: rpcErr } = await adminClient.rpc(
          'upsert_product_movement_analytics',
          {
            p_rows: analyticsRows,
            p_apply_unlocked: applyUnlocked,
          }
        );
        if (rpcErr) return jsonResponse(400, { error: rpcErr.message });
        upsertedCount = Number((rpcRes as { upserted_count?: number } | null)?.upserted_count ?? 0);
      }

      const nextOffset = offset + slice.length;
      return jsonResponse(200, {
        success: true,
        dbName: acc.dbName,
        months,
        totalProducts: allActive.length,
        processedOffset: offset,
        processedCount: slice.length,
        upsertedCount,
        hasMore: nextOffset < allActive.length,
        nextOffset,
        ...(offset === 0 ? { transferMap: transferByItemNo } : {}),
      });
    }

    return jsonResponse(400, { error: 'Action Accurate tidak dikenal.' });
  } catch (err) {
    return jsonResponse(500, { error: err instanceof Error ? err.message : 'Internal server error' });
  }
});
