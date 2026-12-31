// Supabase Edge Function: accurate-webhook
// Menangani Webhook Real-Time Accurate Online (Faktur Pembelian & Barang/Jasa)
// serta Jadwal Cadangan Harian (daily_sync) secara aman.
// Semua perubahan HPP SELALU masuk ke Approval Harga (PENDING) — tidak pernah auto-ACC tanpa keputusan Administrator.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-webhook-secret, x-api-timestamp, x-api-signature, x-accurate-signature',
  'Access-Control-Allow-Methods': 'GET, POST, HEAD, OPTIONS',
};

function jsonResponse(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length || ab.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i += 1) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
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
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

async function fetchAccurateWithRetry(
  doFetch: () => Promise<Response>,
  context: string
): Promise<Record<string, unknown>> {
  const backoffs = [350, 900];
  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= backoffs.length; attempt += 1) {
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

function formatAccurateDate(isoDate: string): string {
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

interface AccurateClient {
  dbName: string;
  get: (pathAndQuery: string) => Promise<Record<string, unknown>>;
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
      const msg = Array.isArray(infoJson?.d)
        ? infoJson.d.join(', ')
        : infoJson?.message || 'Gagal membuka database via API Token.';
      throw new Error(msg);
    }

    return {
      dbName,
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
    };
  }

  throw new Error('ACCURATE_API_TOKEN dan ACCURATE_SIGNATURE_SECRET belum tersedia di Supabase Secrets.');
}

interface AccurateItemDetail {
  id: number;
  no: string;
  name: string;
  suspended?: boolean;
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
}

function buildUnitMeta(it: AccurateItemDetail) {
  const baseUnitName = String(it.unit1?.name ?? 'PCS').trim() || 'Pcs';
  const ratiosByUnitName = new Map<string, number>();
  ratiosByUnitName.set(baseUnitName.toUpperCase(), 1);
  const pairs: Array<[string | undefined, number | undefined]> = [
    [it.unit2?.name, it.ratio2],
    [it.unit3?.name, it.ratio3],
    [it.unit4?.name, it.ratio4],
    [it.unit5?.name, it.ratio5],
  ];
  for (const [uName, uRatio] of pairs) {
    const cleanU = String(uName ?? '').trim().toUpperCase();
    const cleanR = Number(uRatio ?? 0);
    if (cleanU && Number.isFinite(cleanR) && cleanR > 0) {
      ratiosByUnitName.set(cleanU, cleanR);
    }
  }
  return { baseUnitName, ratiosByUnitName };
}

interface ParsedInvoiceLineCandidate {
  itemId: number;
  unitHpp: number;
  exactRawPerUnit: number;
  exactUnitHpp: number;
  exactExpensePerUnit: number;
  rawLinePrice: number;
  lineRatio: number;
  unitName: string;
  baseUnitLabel: string;
  qty: number;
  invoiceNo: string;
  transDateIso: string | null;
  vendor: string;
  notes: string;
  isSuspect: boolean;
}

function extractInvoiceCandidates(
  invDetail: Record<string, unknown>,
  itemMetaById: Map<number, AccurateItemDetail>
): ParsedInvoiceLineCandidate[] {
  const detailItems = (invDetail.detailItem ?? []) as Array<Record<string, unknown>>;
  if (detailItems.length === 0) return [];

  const invNo = String(invDetail.number ?? '').trim();
  const transDateIso = parseAccurateDateToIso(String(invDetail.transDate ?? ''));
  const vendorName = String((invDetail.vendor as { name?: string } | undefined)?.name ?? '').trim();
  const fxRate = Number(invDetail.rate ?? 1);
  const effectiveRate = Number.isFinite(fxRate) && fxRate > 0 ? fxRate : 1;

  const rawExpenses = (invDetail.detailExpense ?? []) as Array<Record<string, unknown>>;
  const allocatedExpenseTotal = rawExpenses.reduce((sum, exp) => {
    const allocFlag =
      exp?.allocateToItemCost === true ||
      exp?.allocateToItemCost === 'true' ||
      exp?.isAllocateToItemCost === true;
    const amt = Number(exp?.expenseAmount ?? exp?.amount ?? 0);
    if (!allocFlag || !Number.isFinite(amt) || amt <= 0) return sum;
    return sum + amt * effectiveRate;
  }, 0);

  const allLinesBaseTotal = detailItems.reduce((sum, l) => {
    const lQty = Number(l?.quantity ?? 0);
    const lUnit = Number(l?.unitPrice ?? 0);
    const lTotal = Number(l?.totalPrice ?? 0);
    const lineVal =
      lQty > 0 && lTotal > 0 ? lTotal * effectiveRate : lQty > 0 && lUnit > 0 ? lUnit * lQty * effectiveRate : 0;
    return sum + (lineVal > 0 ? lineVal : 0);
  }, 0);

  const out: ParsedInvoiceLineCandidate[] = [];

  for (const line of detailItems) {
    const lineItemObj = line?.item as { id?: number } | undefined;
    const itemId = Number(lineItemObj?.id ?? 0);
    const qty = Number(line?.quantity ?? 0);
    const rawUnitPrice = Number(line?.unitPrice ?? 0);
    const rawTotalPrice = Number(line?.totalPrice ?? 0);
    const rawLinePrice =
      qty > 0 && rawTotalPrice > 0 ? (rawTotalPrice / qty) * effectiveRate : rawUnitPrice * effectiveRate;

    if (itemId <= 0 || rawLinePrice <= 0) continue;

    const lineBaseTotal = qty > 0 ? rawLinePrice * qty : rawLinePrice;
    const allocatedExpenseForLine =
      allocatedExpenseTotal > 0 && allLinesBaseTotal > 0
        ? allocatedExpenseTotal * (lineBaseTotal / allLinesBaseTotal)
        : 0;
    const rawExpensePerLineUnit = qty > 0 ? allocatedExpenseForLine / qty : 0;
    const effectiveRawLinePrice = rawLinePrice + rawExpensePerLineUnit;

    const accItem = itemMetaById.get(itemId);
    const unitMeta = accItem ? buildUnitMeta(accItem) : null;
    const baseUnitLabel = unitMeta?.baseUnitName ?? 'Pcs';

    const unitObj = typeof line?.itemUnit === 'object' && line.itemUnit ? (line.itemUnit as Record<string, unknown>) : null;
    const unitName = String(
      unitObj?.name ?? (typeof line?.itemUnit === 'string' ? line.itemUnit : '') ?? line?.itemUnitName ?? ''
    ).trim();

    let lineRatio = Number(line?.unitRatio ?? line?.ratio ?? unitObj?.ratio ?? 0);
    if ((!Number.isFinite(lineRatio) || lineRatio <= 1) && unitName && unitMeta) {
      const mappedRatio = unitMeta.ratiosByUnitName.get(unitName.toUpperCase());
      if (mappedRatio && mappedRatio > 1) lineRatio = mappedRatio;
    }
    if (!Number.isFinite(lineRatio) || lineRatio < 1) lineRatio = 1;

    const exactPerUnit = effectiveRawLinePrice / lineRatio;
    const exactExpensePerUnit = rawExpensePerLineUnit / lineRatio;
    const unitHpp = ceilHpp1(exactPerUnit);
    const exactUnitHpp = roundHpp2(exactPerUnit);

    const avgRef = ceilHpp1(Number(accItem?.balanceUnitCost ?? accItem?.avgCost ?? accItem?.cost ?? 0));
    const isSuspect = lineRatio <= 1 && avgRef >= 50 && unitHpp >= avgRef * 5;

    const ceilSuffix =
      exactUnitHpp !== unitHpp
        ? `${formatRpLabel(exactUnitHpp)} → bulat ${formatRpLabel(unitHpp)}/${baseUnitLabel}`
        : `${formatRpLabel(unitHpp)}/${baseUnitLabel}`;
    const expenseTag =
      roundHpp2(exactExpensePerUnit) > 0
        ? ` (incl. alokasi biaya +${formatRpLabel(exactExpensePerUnit)})`
        : '';
    const baseDesc =
      lineRatio > 1
        ? `Faktur ${qty} ${unitName || baseUnitLabel} (${formatRpLabel(effectiveRawLinePrice)} ÷ ${lineRatio}) → ${ceilSuffix}${expenseTag}`
        : `Faktur ${qty} ${unitName || baseUnitLabel} @ ${ceilSuffix}${expenseTag}`;
    const notes = isSuspect
      ? `[CEK SATUAN: ${formatRpLabel(unitHpp)} jauh di atas avgCost ${formatRpLabel(avgRef)}] • ${baseDesc}`
      : baseDesc;

    out.push({
      itemId,
      unitHpp,
      exactRawPerUnit: exactPerUnit,
      exactUnitHpp,
      exactExpensePerUnit: roundHpp2(exactExpensePerUnit),
      rawLinePrice: effectiveRawLinePrice,
      lineRatio,
      unitName: unitName || baseUnitLabel,
      baseUnitLabel,
      qty,
      invoiceNo: invNo,
      transDateIso,
      vendor: vendorName,
      notes,
      isSuspect,
    });
  }

  return out;
}

interface SupplierPriceUpsertRow {
  product_id: string;
  supplier_name: string;
  unit_price: number;
  invoice_no: string | null;
  invoice_date: string | null;
  notes: string;
  source: 'ACCURATE_API';
}

function collectSupplierPriceCandidate(
  map: Map<string, SupplierPriceUpsertRow>,
  productId: string,
  candidate: {
    unitHpp: number;
    vendor: string;
    invoiceNo: string;
    transDateIso: string | null;
    notes: string;
    isSuspect: boolean;
  },
  noteSuffix = ''
) {
  const cleanVendor = String(candidate.vendor ?? '').trim();
  if (!cleanVendor || candidate.unitHpp <= 0 || candidate.isSuspect) return;
  const key = `${productId}|${cleanVendor.toUpperCase()}`;
  const prev = map.get(key);
  const invDate = candidate.transDateIso ?? '';
  const invNo = candidate.invoiceNo ?? '';
  const prevDate = prev?.invoice_date ?? '';
  const prevNo = prev?.invoice_no ?? '';
  if (!prev || invDate > prevDate || (invDate === prevDate && invNo >= prevNo)) {
    map.set(key, {
      product_id: productId,
      supplier_name: cleanVendor,
      unit_price: candidate.unitHpp,
      invoice_no: invNo || null,
      invoice_date: invDate || null,
      notes: noteSuffix ? `${candidate.notes}${noteSuffix}` : candidate.notes,
      source: 'ACCURATE_API',
    });
  }
}

async function flushSupplierPriceRows(
  adminClient: ReturnType<typeof createClient>,
  map: Map<string, SupplierPriceUpsertRow>
): Promise<number> {
  const rows = Array.from(map.values());
  let upserted = 0;
  for (let i = 0; i < rows.length; i += 300) {
    const chunk = rows.slice(i, i + 300);
    const { data, error } = await adminClient.rpc('upsert_product_supplier_prices', { p_rows: chunk });
    if (error) {
      console.error('accurate-webhook upsert_product_supplier_prices error:', error.message);
    } else {
      upserted += Number((data as { upserted_count?: number } | null)?.upserted_count ?? 0);
    }
  }
  return upserted;
}

async function syncWarehouseStocksForDb(
  acc: { get: (pathAndQuery: string) => Promise<Record<string, unknown>> },
  adminClient: ReturnType<typeof createClient>
): Promise<number> {
  const fetchWhStock = async (whName: string) => {
    const byId = new Map<number, number>();
    const byNo = new Map<string, number>();
    let p = 1;
    while (p <= 30) {
      const res = await acc.get(
        `/item/list-stock.do?warehouseName=${encodeURIComponent(whName)}&sp.page=${p}&sp.pageSize=100`
      );
      const rows = (res.d ?? []) as Array<{ id?: number; no?: string; quantity?: number }>;
      if (rows.length === 0) break;
      for (const r of rows) {
        const q = Number(r.quantity ?? 0) || 0;
        if (r.id) byId.set(Number(r.id), q);
        if (r.no) byNo.set(String(r.no).trim().toUpperCase(), q);
      }
      const pc = Number((res.sp as { pageCount?: number } | undefined)?.pageCount ?? 1);
      if (p >= pc) break;
      p += 1;
    }
    return { byId, byNo };
  };

  const [jMap, sMap, tMap] = await Promise.all([
    fetchWhStock('Gudang Yogyakarta'),
    fetchWhStock('Gudang Semarang'),
    fetchWhStock('Transit (AOL System)').catch(() => ({
      byId: new Map<number, number>(),
      byNo: new Map<string, number>(),
    })),
  ]);

  const { data: activeProds } = await adminClient
    .from('products')
    .select('id, kode_barang, konversi_satuan, accurate_item_id')
    .eq('is_active', true);

  const stockRows: Array<Record<string, unknown>> = [];
  for (const p of activeProds ?? []) {
    const accId = Number(p.accurate_item_id ?? 0);
    const kodeKey = String(p.kode_barang ?? '').trim().toUpperCase();
    const conv = Number(p.konversi_satuan ?? 1) || 1;
    const jQ = (accId > 0 ? jMap.byId.get(accId) : undefined) ?? jMap.byNo.get(kodeKey);
    const sQ = (accId > 0 ? sMap.byId.get(accId) : undefined) ?? sMap.byNo.get(kodeKey);
    const tQ = (accId > 0 ? tMap.byId.get(accId) : undefined) ?? tMap.byNo.get(kodeKey) ?? 0;
    if (jQ === undefined && sQ === undefined) continue;
    const jogjaStock = Math.round(((jQ ?? 0) / conv) * 100) / 100;
    const semarangStock = Math.round(((sQ ?? 0) / conv) * 100) / 100;
    const transitStock = Math.round((tQ / conv) * 100) / 100;
    const totalStock = Math.round((jogjaStock + semarangStock) * 100) / 100;
    stockRows.push({
      product_id: p.id,
      jogja_stock: jogjaStock,
      semarang_stock: semarangStock,
      transit_stock: transitStock,
      total_stock: totalStock,
      available_to_sell: totalStock,
    });
  }

  let stockUpsertedCount = 0;
  for (let i = 0; i < stockRows.length; i += 400) {
    const chunk = stockRows.slice(i, i + 400);
    const { data: stRes } = await adminClient.rpc('upsert_product_warehouse_stocks', {
      p_rows: chunk,
    });
    stockUpsertedCount += Number((stRes as { upserted_count?: number } | null)?.upserted_count ?? 0);
  }
  return stockUpsertedCount;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const adminClient = createClient(supabaseUrl, serviceRoleKey);

  const logEvent = async (entry: {
    trigger_source: 'WEBHOOK' | 'CRON' | 'PING';
    event_type: string;
    reference_no?: string | null;
    queued_count?: number;
    new_products_count?: number;
    status: 'SUCCESS' | 'IGNORED' | 'ERROR';
    summary?: string;
  }): Promise<string | null> => {
    try {
      const { error } = await adminClient.from('accurate_webhook_logs').insert({
        trigger_source: entry.trigger_source,
        event_type: entry.event_type,
        reference_no: entry.reference_no ?? null,
        queued_count: entry.queued_count ?? 0,
        new_products_count: entry.new_products_count ?? 0,
        status: entry.status,
        summary: entry.summary ?? null,
      });
      if (error) {
        console.error('[accurate-webhook] logEvent insert error:', error.message, error);
        return error.message;
      }
      return null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[accurate-webhook] logEvent exception:', msg);
      return msg;
    }
  };

  try {
    const webhookSecret = Deno.env.get('ACCURATE_WEBHOOK_SECRET')?.trim() ?? '';
    if (!webhookSecret) {
      return jsonResponse(503, { error: 'ACCURATE_WEBHOOK_SECRET belum dikonfigurasi di Supabase Secrets.' });
    }

    const reqUrl = new URL(req.url);
    const providedSecret =
      reqUrl.searchParams.get('secret')?.trim() ||
      req.headers.get('x-webhook-secret')?.trim() ||
      '';

    if (!timingSafeEqualStr(providedSecret, webhookSecret)) {
      return jsonResponse(401, { error: 'Unauthorized webhook/cron request.' });
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      const logError = await logEvent({
        trigger_source: 'PING',
        event_type: 'PING_VERIFY',
        status: 'SUCCESS',
        summary: 'Verifikasi Target URL Webhook Accurate berhasil.',
      });
      return jsonResponse(200, {
        ok: true,
        service: 'accurate-webhook',
        logInserted: logError === null,
        logError,
      });
    }

    const rawText = await req.text();
    if (!rawText.trim()) {
      const logError = await logEvent({
        trigger_source: 'PING',
        event_type: 'EMPTY_PING',
        status: 'SUCCESS',
        summary: 'Ping webhook Accurate diterima.',
      });
      return jsonResponse(200, {
        ok: true,
        ping: true,
        logInserted: logError === null,
        logError,
      });
    }

    console.log('[accurate-webhook] POST payload:', rawText.slice(0, 1500));

    let body: unknown;
    try {
      body = JSON.parse(rawText);
    } catch {
      await logEvent({
        trigger_source: 'WEBHOOK',
        event_type: 'INVALID_JSON',
        status: 'ERROR',
        summary: `Payload bukan JSON valid: ${rawText.slice(0, 350)}`,
      });
      return jsonResponse(400, { error: 'Payload JSON tidak valid.' });
    }

    // Load mappings, existing products, and pending HPP requests
    const [{ data: mappings }, { data: existingProducts }, { data: pendingReqs }] = await Promise.all([
      adminClient.from('accurate_category_mappings').select('*'),
      adminClient
        .from('products')
        .select('id, kode_barang, nama_produk, category_id, hpp_beli, nilai_satuan_accurate, konversi_satuan, is_active, accurate_item_id'),
      adminClient
        .from('hpp_change_requests')
        .select('id, product_id, invoice_no, hpp_baru, notes')
        .eq('status', 'PENDING'),
    ]);

    const activeMapByAccName = new Map<string, string>();
    for (const m of mappings ?? []) {
      if (m.action === 'MAP' && m.target_category_id) {
        activeMapByAccName.set(String(m.accurate_category_name).trim().toUpperCase(), m.target_category_id);
      }
    }

    const prodByAccId = new Map(
      (existingProducts ?? []).filter((p) => p.accurate_item_id).map((p) => [p.accurate_item_id!, p])
    );
    const prodByKode = new Map(
      (existingProducts ?? []).map((p) => [String(p.kode_barang).trim().toUpperCase(), p])
    );
    const pendingByKey = new Set(
      (pendingReqs ?? []).map(
        (r) => `${r.product_id}|${r.invoice_no ?? ''}|${ceilHpp1(Number(r.hpp_baru))}`
      )
    );
    const pendingByProdInvoice = new Map<string, Array<{ id: string; hpp_baru: number }>>();
    for (const r of pendingReqs ?? []) {
      const k = `${r.product_id}|${r.invoice_no ?? ''}`;
      const arr = pendingByProdInvoice.get(k) ?? [];
      arr.push({ id: r.id, hpp_baru: ceilHpp1(Number(r.hpp_baru)) });
      pendingByProdInvoice.set(k, arr);
    }

    const fetchNearestCost = async (itemNo: string): Promise<number> => {
      if (!itemNo.trim()) return 0;
      const res = await acc
        .get(`/item/get-nearest-cost.do?itemNo=${encodeURIComponent(itemNo.trim())}`)
        .catch(() => null);
      const costVal = Number((res as { d?: { cost?: number } } | null)?.d?.cost ?? 0);
      return Number.isFinite(costVal) && costVal > 0 ? costVal : 0;
    };

    const ensureProductForAccItem = async (
      item: AccurateItemDetail
    ): Promise<{ product: (typeof existingProducts)[number] | null; created: boolean }> => {
      const existing = prodByAccId.get(item.id) ?? prodByKode.get(String(item.no ?? '').trim().toUpperCase());
      const accCatName = String(item.itemCategory?.name ?? '').trim();
      const targetCatId = activeMapByAccName.get(accCatName.toUpperCase());
      const conv = Number(existing?.konversi_satuan ?? 1) || 1;
      let rawValuation = Number(item.balanceUnitCost ?? item.avgCost ?? item.cost ?? 0);
      if (rawValuation <= 0 && item.no) {
        rawValuation = await fetchNearestCost(String(item.no));
      }
      const nilaiSatuan = ceilHpp1(rawValuation / conv);

      if (existing) {
        const patch: Record<string, unknown> = {};
        if (!existing.accurate_item_id) patch.accurate_item_id = item.id;
        if (item.suspended && existing.is_active) patch.is_active = false;
        if (!item.suspended && !existing.is_active && targetCatId) patch.is_active = true;
        if (item.name && item.name.trim() && item.name.trim() !== existing.nama_produk) {
          patch.nama_produk = item.name.trim();
        }
        if (nilaiSatuan > 0 && Math.abs(nilaiSatuan - Number(existing.nilai_satuan_accurate ?? 0)) >= 1) {
          patch.nilai_satuan_accurate = nilaiSatuan;
        }
        if (Object.keys(patch).length > 0) {
          await adminClient.from('products').update(patch).eq('id', existing.id);
        }
        return { product: existing, created: false };
      }

      if (item.suspended || !targetCatId) {
        return { product: null, created: false };
      }

      const baseUnit = String(item.unit1?.name ?? 'Pcs').trim() || 'Pcs';
      const { data: inserted, error: insErr } = await adminClient
        .from('products')
        .upsert(
          {
            kode_barang: String(item.no).trim(),
            nama_produk: String(item.name).trim(),
            category_id: targetCatId,
            satuan: baseUnit,
            hpp_beli: 0,
            nilai_satuan_accurate: nilaiSatuan,
            accurate_item_id: item.id,
            accurate_category_name: accCatName,
            hpp_source: 'ACCURATE_API',
            last_hpp_sync_at: new Date().toISOString(),
            is_active: true,
          },
          { onConflict: 'kode_barang' }
        )
        .select('id, kode_barang, nama_produk, category_id, hpp_beli, nilai_satuan_accurate, konversi_satuan, is_active, accurate_item_id')
        .single();

      if (insErr || !inserted) return { product: null, created: false };
      prodByAccId.set(item.id, inserted);
      prodByKode.set(String(inserted.kode_barang).trim().toUpperCase(), inserted);
      return { product: inserted, created: true };
    };

    const queueHppProposal = async (params: {
      product: NonNullable<typeof existingProducts>[number];
      hppBaru: number;
      invoiceNo: string | null;
      invoiceDate: string | null;
      supplierName: string | null;
      notes: string;
    }): Promise<boolean> => {
      const conv = Number(params.product.konversi_satuan ?? 1) || 1;
      const adjustedHpp = ceilHpp1(params.hppBaru / conv);
      if (adjustedHpp <= 0) return false;

      const currentHpp = ceilHpp1(Number(params.product.hpp_beli ?? 0));
      if (Math.abs(adjustedHpp - currentHpp) < 1) return false;

      const key = `${params.product.id}|${params.invoiceNo ?? ''}|${adjustedHpp}`;
      if (pendingByKey.has(key)) return false;

      // If this exact invoice already has a PENDING row with an older HPP (invoice edited in Accurate), supersede the stale PENDING row
      if (params.invoiceNo) {
        const prevRows = pendingByProdInvoice.get(`${params.product.id}|${params.invoiceNo}`) ?? [];
        for (const oldRow of prevRows) {
          if (oldRow.hpp_baru !== adjustedHpp) {
            await adminClient
              .from('hpp_change_requests')
              .update({
                status: 'REJECTED',
                notes: `Diperbarui oleh edit faktur Accurate (${formatRpLabel(oldRow.hpp_baru)} → ${formatRpLabel(adjustedHpp)})`,
                reviewed_at: new Date().toISOString(),
              })
              .eq('id', oldRow.id)
              .eq('status', 'PENDING');
          }
        }
      }

      const { data: insertedReq, error: reqErr } = await adminClient
        .from('hpp_change_requests')
        .insert({
          product_id: params.product.id,
          source: 'ACCURATE_API',
          invoice_no: params.invoiceNo,
          invoice_date: params.invoiceDate,
          supplier_name: params.supplierName,
          hpp_lama: currentHpp,
          hpp_baru: adjustedHpp,
          status: 'PENDING',
          notes: params.notes,
        })
        .select('id, hpp_baru')
        .single();

      if (reqErr) return false;
      pendingByKey.add(key);
      if (params.invoiceNo && insertedReq?.id) {
        const k = `${params.product.id}|${params.invoiceNo}`;
        const arr = pendingByProdInvoice.get(k) ?? [];
        arr.push({ id: insertedReq.id, hpp_baru: adjustedHpp });
        pendingByProdInvoice.set(k, arr);
      }
      return true;
    };

    const acc = await connectAccurate();
    const cronAction =
      typeof body === 'object' && body !== null && !Array.isArray(body)
        ? String((body as Record<string, unknown>).action ?? '')
        : '';
    const isCron = cronAction === 'daily_sync' || cronAction === 'auto_sync';
    const isAutoPoll = cronAction === 'auto_sync';

    // =========================================================================
    // MODE A: SCHEDULED AUTO-SYNC / DAILY BACKUP (GitHub Actions / Cron)
    // - auto_sync: lightweight lookback (default 2 days), fetches only items on those invoices (~3-5s)
    // - daily_sync: full 7-day backup + Nilai Satuan refresh across all active items
    // =========================================================================
    if (isCron) {
      const lookbackDays = Math.min(
        30,
        Math.max(1, Number((body as Record<string, unknown>).lookbackDays ?? (isAutoPoll ? 2 : 7)) || (isAutoPoll ? 2 : 7))
      );
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - lookbackDays);
      const cutoffIso = d.toISOString().slice(0, 10);
      const cutoffFormatted = formatAccurateDate(cutoffIso);

      const itemMetaById = new Map<number, AccurateItemDetail>();
      let newProductsCount = 0;
      let queuedCount = 0;

      if (!isAutoPoll) {
        // Full daily backup: pull active items for metadata & Nilai Satuan (balanceUnitCost)
        const activeItems: AccurateItemDetail[] = [];
        let page = 1;
        while (page <= 30) {
          const res = await acc.get(
            `/item/list.do?fields=id,no,name,itemType,suspended,itemCategory,unit1,unit2,ratio2,unit3,ratio3,unit4,ratio4,unit5,ratio5,balanceUnitCost,cost&filter.suspended=false&filter.itemType=INVENTORY&sp.page=${page}&sp.pageSize=100`
          );
          const rows = (res.d ?? []) as AccurateItemDetail[];
          if (rows.length === 0) break;
          activeItems.push(...rows);
          const pageCount = Number((res.sp as { pageCount?: number } | undefined)?.pageCount ?? 1);
          if (page >= pageCount) break;
          page += 1;
        }

        for (const it of activeItems) itemMetaById.set(it.id, it);
        const productMetaBatch: Array<{ id: string; patch: Record<string, unknown> }> = [];
        const pendingProductIds = new Set((pendingReqs ?? []).map((r) => r.product_id));

        // Fallback get-nearest-cost hanya untuk barang yang balanceUnitCost=0 & perlu update Nilai Satuan
        const zeroCostItems = activeItems.filter((it) => {
          const rawCost = Number(it.balanceUnitCost ?? it.avgCost ?? it.cost ?? 0);
          if (rawCost > 0) return false;
          const existing = prodByAccId.get(it.id) ?? prodByKode.get(String(it.no ?? '').trim().toUpperCase());
          if (existing) {
            return Number(existing.nilai_satuan_accurate ?? 0) <= 0 || pendingProductIds.has(existing.id);
          }
          const accCatName = String(it.itemCategory?.name ?? '').trim().toUpperCase();
          return activeMapByAccName.has(accCatName);
        });
        const nearestByItemNo = new Map<string, number>();
        for (let i = 0; i < Math.min(zeroCostItems.length, 80); i += 8) {
          const batch = zeroCostItems.slice(i, i + 8);
          const vals = await Promise.all(batch.map((it) => fetchNearestCost(String(it.no ?? ''))));
          batch.forEach((it, idx) => {
            if (vals[idx] > 0) nearestByItemNo.set(String(it.no ?? '').trim().toUpperCase(), vals[idx]);
          });
        }

        for (const it of activeItems) {
          const existing = prodByAccId.get(it.id) ?? prodByKode.get(String(it.no ?? '').trim().toUpperCase());
          if (existing) {
            const conv = Number(existing.konversi_satuan ?? 1) || 1;
            const accCatName = String(it.itemCategory?.name ?? '').trim();
            const targetCatId = activeMapByAccName.get(accCatName.toUpperCase());
            const rawVal =
              Number(it.balanceUnitCost ?? it.avgCost ?? it.cost ?? 0) ||
              nearestByItemNo.get(String(it.no ?? '').trim().toUpperCase()) ||
              0;
            const nilaiSatuan = ceilHpp1(rawVal / conv);

            const patch: Record<string, unknown> = {};
            if (!existing.accurate_item_id) patch.accurate_item_id = it.id;
            if (it.name && it.name.trim() && it.name.trim() !== existing.nama_produk) {
              patch.nama_produk = it.name.trim();
            }
            if (!it.suspended && !existing.is_active && targetCatId) patch.is_active = true;
            if (nilaiSatuan > 0 && Math.abs(nilaiSatuan - Number(existing.nilai_satuan_accurate ?? 0)) >= 1) {
              patch.nilai_satuan_accurate = nilaiSatuan;
            }
            if (Object.keys(patch).length > 0) {
              productMetaBatch.push({ id: existing.id, patch });
            }
            continue;
          }
          const { created } = await ensureProductForAccItem(it);
          if (created) newProductsCount += 1;
        }

        for (let i = 0; i < productMetaBatch.length; i += 15) {
          const chunk = productMetaBatch.slice(i, i + 15);
          await Promise.all(
            chunk.map((u) => adminClient.from('products').update(u.patch).eq('id', u.id))
          );
        }
      }

      // Scan purchase invoices >= lookback cutoff
      const allInvoices: Array<{ id: number; transDate: string }> = [];
      let invPage = 1;
      while (invPage <= (isAutoPoll ? 5 : 15)) {
        const invList = await acc.get(
          `/purchase-invoice/list.do?fields=id,transDate&filter.transDate.op=GREATER_EQUAL_THAN&filter.transDate.val=${encodeURIComponent(cutoffFormatted)}&sp.sort=transDate|desc&sp.page=${invPage}&sp.pageSize=100`
        );
        const rows = (invList.d ?? []) as typeof allInvoices;
        if (rows.length === 0) break;
        let hitBeforeCutoff = false;
        for (const r of rows) {
          const iso = parseAccurateDateToIso(r.transDate);
          if (iso && iso < cutoffIso) {
            hitBeforeCutoff = true;
            continue;
          }
          allInvoices.push(r);
        }
        if (hitBeforeCutoff) break;
        const pageCount = Number((invList.sp as { pageCount?: number } | undefined)?.pageCount ?? 1);
        if (invPage >= pageCount) break;
        invPage += 1;
      }

      const fetchedInvDetails: Array<Record<string, unknown>> = [];
      for (let i = 0; i < allInvoices.length; i += 4) {
        const batch = allInvoices.slice(i, i + 4);
        const details = await Promise.all(
          batch.map((inv) => acc.get(`/purchase-invoice/detail.do?id=${inv.id}`).catch(() => null))
        );
        for (const det of details) {
          const invDetail = (det as { d?: Record<string, unknown> } | null)?.d;
          if (invDetail) fetchedInvDetails.push(invDetail);
        }
      }

      if (isAutoPoll && fetchedInvDetails.length > 0) {
        const neededIds = new Set<number>();
        for (const invDetail of fetchedInvDetails) {
          const lines = (invDetail.detailItem ?? []) as Array<Record<string, unknown>>;
          for (const line of lines) {
            const lid = Number((line.item as { id?: number } | undefined)?.id ?? 0);
            if (lid > 0 && !itemMetaById.has(lid)) neededIds.add(lid);
          }
        }
        const idsArr = Array.from(neededIds);
        for (let i = 0; i < idsArr.length; i += 6) {
          const batchIds = idsArr.slice(i, i + 6);
          const itemDetails = await Promise.all(
            batchIds.map((id) => acc.get(`/item/detail.do?id=${id}`).catch(() => null))
          );
          for (const res of itemDetails) {
            const it = (res as { d?: AccurateItemDetail } | null)?.d;
            if (it?.id) {
              itemMetaById.set(it.id, it);
              const { created } = await ensureProductForAccItem(it);
              if (created) newProductsCount += 1;
            }
          }
        }
      }

      const supplierMap = new Map<string, SupplierPriceUpsertRow>();
      for (const invDetail of fetchedInvDetails) {
        const candidates = extractInvoiceCandidates(invDetail, itemMetaById);
        for (const c of candidates) {
          const accItem = itemMetaById.get(c.itemId);
          if (!accItem) continue;
          const prod = prodByAccId.get(c.itemId) ?? prodByKode.get(accItem.no.trim().toUpperCase());
          if (!prod) continue;
          collectSupplierPriceCandidate(supplierMap, prod.id, c);
          const queued = await queueHppProposal({
            product: prod,
            hppBaru: c.exactRawPerUnit,
            invoiceNo: c.invoiceNo || null,
            invoiceDate: c.transDateIso,
            supplierName: c.vendor || null,
            notes: c.notes,
          });
          if (queued) queuedCount += 1;
        }
      }
      const supplierUpsertedCount = await flushSupplierPriceRows(adminClient, supplierMap);

      // Sinkronkan juga stok gudang Jogja, Semarang & Transit secara otomatis (~1-2 detik)
      let stockUpsertedCount = 0;
      try {
        stockUpsertedCount = await syncWarehouseStocksForDb(acc, adminClient);
      } catch (stockErr) {
        console.error('accurate-webhook stock sync warning:', stockErr);
      }

      const summary = isAutoPoll
        ? `Auto-sync berkala (${allInvoices.length} faktur sejak ${cutoffIso}): ${queuedCount} antrean HPP, ${supplierUpsertedCount} harga supplier, ${stockUpsertedCount} stok gudang, ${newProductsCount} produk baru.`
        : `Jadwal cadangan harian (${allInvoices.length} faktur sejak ${cutoffIso}): ${queuedCount} antrean HPP baru, ${supplierUpsertedCount} harga supplier, ${stockUpsertedCount} stok gudang, ${newProductsCount} produk baru.`;

      let logError: string | null = null;
      if (!isAutoPoll || queuedCount > 0 || newProductsCount > 0 || supplierUpsertedCount > 0) {
        logError = await logEvent({
          trigger_source: 'CRON',
          event_type: isAutoPoll ? 'AUTO_SYNC' : 'DAILY_SYNC',
          queued_count: queuedCount,
          new_products_count: newProductsCount,
          status: 'SUCCESS',
          summary,
        });
      }

      return jsonResponse(200, {
        success: true,
        mode: isAutoPoll ? 'auto_sync' : 'daily_sync',
        dbName: acc.dbName,
        invoicesScanned: allInvoices.length,
        queuedCount,
        supplierUpsertedCount,
        stockUpsertedCount,
        newProductsCount,
        logInserted: logError === null,
        logError,
      });
    }

    // =========================================================================
    // MODE B: REAL-TIME ACCURATE WEBHOOK EVENTS
    // =========================================================================
    const rawEvents = Array.isArray(body) ? body : [body];
    let totalQueued = 0;
    let totalNewProducts = 0;
    const processedRefs: string[] = [];
    const seenTypes: string[] = [];

    for (const evObj of rawEvents) {
      if (!evObj || typeof evObj !== 'object') continue;
      const ev = evObj as Record<string, unknown>;
      const rawType = String(
        ev.type ?? ev.event ?? ev.eventType ?? ev.module ?? ev.entity ?? ev.object ?? ''
      )
        .trim()
        .toUpperCase();
      seenTypes.push(rawType || 'UNKNOWN');

      const candidateContainer = ev.data ?? ev.d ?? ev.items ?? ev.records ?? ev.payload;
      const dataItems = Array.isArray(candidateContainer)
        ? candidateContainer
        : candidateContainer && typeof candidateContainer === 'object'
          ? [candidateContainer]
          : ev.id || ev.invoiceId || ev.purchaseInvoiceId || ev.itemId || ev.number || ev.invoiceNo
            ? [ev]
            : [];

      if (rawType.includes('PURCHASE_INVOICE') || rawType.includes('FAKTUR_PEMBELIAN')) {
        for (const row of dataItems) {
          if (!row || typeof row !== 'object') continue;
          const rec = row as Record<string, unknown>;
          let invId = Number(rec.id ?? rec.invoiceId ?? rec.purchaseInvoiceId ?? rec.transactionId ?? 0);
          const fallbackInvNo = String(rec.number ?? rec.invoiceNo ?? rec.purchaseInvoiceNo ?? rec.no ?? '').trim();

          if ((!Number.isFinite(invId) || invId <= 0) && fallbackInvNo) {
            const lookupRes = await acc
              .get(
                `/purchase-invoice/list.do?fields=id,number&filter.number.op=EQUAL&filter.number.val=${encodeURIComponent(fallbackInvNo)}`
              )
              .catch(() => null);
            const firstMatch = ((lookupRes as { d?: Array<{ id?: number }> } | null)?.d ?? [])[0];
            if (firstMatch?.id) invId = Number(firstMatch.id);
          }

          if (!Number.isFinite(invId) || invId <= 0) continue;

          const detRes = await acc.get(`/purchase-invoice/detail.do?id=${invId}`).catch(() => null);
          const invDetail = (detRes as { d?: Record<string, unknown> } | null)?.d;
          if (!invDetail) continue;

          const invNo = String(invDetail.number ?? fallbackInvNo ?? invId);
          processedRefs.push(invNo);

          // Fetch fresh item metadata for items in this invoice
          const lineItems = (invDetail.detailItem ?? []) as Array<Record<string, unknown>>;
          const uniqueItemIds = Array.from(
            new Set(
              lineItems
                .map((l) => Number((l?.item as { id?: number } | undefined)?.id ?? 0))
                .filter((id) => id > 0)
            )
          );

          const itemMetaById = new Map<number, AccurateItemDetail>();
          for (let i = 0; i < uniqueItemIds.length; i += 4) {
            const batch = uniqueItemIds.slice(i, i + 4);
            const itemResList = await Promise.all(
              batch.map((id) => acc.get(`/item/detail.do?id=${id}`).catch(() => null))
            );
            for (const ir of itemResList) {
              const it = (ir as { d?: AccurateItemDetail } | null)?.d;
              if (it?.id) itemMetaById.set(it.id, it);
            }
          }

          // Ensure products exist in web catalog (with HPP 0 if brand new)
          for (const it of itemMetaById.values()) {
            const { created } = await ensureProductForAccItem(it);
            if (created) totalNewProducts += 1;
          }

          const webhookSupplierMap = new Map<string, SupplierPriceUpsertRow>();
          const candidates = extractInvoiceCandidates(invDetail, itemMetaById);
          for (const c of candidates) {
            const accItem = itemMetaById.get(c.itemId);
            if (!accItem) continue;
            const prod = prodByAccId.get(c.itemId) ?? prodByKode.get(accItem.no.trim().toUpperCase());
            if (!prod) continue;
            collectSupplierPriceCandidate(
              webhookSupplierMap,
              prod.id,
              { ...c, invoiceNo: c.invoiceNo || invNo },
              ' • Webhook Accurate'
            );
            const queued = await queueHppProposal({
              product: prod,
              hppBaru: c.exactRawPerUnit,
              invoiceNo: c.invoiceNo || invNo,
              invoiceDate: c.transDateIso,
              supplierName: c.vendor || null,
              notes: `${c.notes} • Webhook Accurate`,
            });
            if (queued) totalQueued += 1;
          }
          await flushSupplierPriceRows(adminClient, webhookSupplierMap);
        }
      } else if (rawType === 'ITEM' || rawType.includes('BARANG')) {
        for (const row of dataItems) {
          if (!row || typeof row !== 'object') continue;
          const rec = row as Record<string, unknown>;
          let itemId = Number(rec.id ?? rec.itemId ?? 0);
          const fallbackItemNo = String(rec.no ?? rec.itemNo ?? rec.code ?? '').trim();

          if ((!Number.isFinite(itemId) || itemId <= 0) && fallbackItemNo) {
            const lookupRes = await acc
              .get(
                `/item/list.do?fields=id,no&filter.no.op=EQUAL&filter.no.val=${encodeURIComponent(fallbackItemNo)}`
              )
              .catch(() => null);
            const firstMatch = ((lookupRes as { d?: Array<{ id?: number }> } | null)?.d ?? [])[0];
            if (firstMatch?.id) itemId = Number(firstMatch.id);
          }

          if (!Number.isFinite(itemId) || itemId <= 0) continue;

          const itemRes = await acc.get(`/item/detail.do?id=${itemId}`).catch(() => null);
          const item = (itemRes as { d?: AccurateItemDetail } | null)?.d;
          if (!item?.id) continue;

          processedRefs.push(item.no || String(item.id));
          const { product, created } = await ensureProductForAccItem(item);
          if (created) totalNewProducts += 1;

          if (product && !item.suspended && Number(product.hpp_beli ?? 0) <= 0) {
            const valCost = Number(item.balanceUnitCost ?? item.avgCost ?? item.cost ?? 0);
            if (valCost > 0) {
              const queued = await queueHppProposal({
                product,
                hppBaru: valCost,
                invoiceNo: 'NILAI-SATUAN',
                invoiceDate: null,
                supplierName: 'Accurate Barang & Jasa',
                notes: 'Webhook Barang Accurate: Nilai Satuan awal',
              });
              if (queued) totalQueued += 1;
            }
          }
        }
      } else if (
        rawType.includes('STOCK') ||
        rawType.includes('STOK') ||
        rawType.includes('MUTASI') ||
        rawType.includes('TRANSFER') ||
        rawType.includes('PEMINDAHAN') ||
        rawType.includes('ADJUSTMENT') ||
        rawType.includes('PENYESUAIAN') ||
        rawType.includes('DELIVERY') ||
        rawType.includes('PENGIRIMAN') ||
        rawType.includes('RECEIVE') ||
        rawType.includes('PENERIMAAN')
      ) {
        const refreshedCount = await syncWarehouseStocksForDb(acc, adminClient).catch(() => 0);
        processedRefs.push(`${rawType}:${refreshedCount}`);
      }
    }

    const eventLabel = seenTypes.join(', ') || 'WEBHOOK_EVENT';
    const refLabel = processedRefs.slice(0, 5).join(', ') || null;
    const logError = await logEvent({
      trigger_source: 'WEBHOOK',
      event_type: eventLabel,
      reference_no: refLabel,
      queued_count: totalQueued,
      new_products_count: totalNewProducts,
      status: processedRefs.length > 0 ? 'SUCCESS' : 'IGNORED',
      summary:
        processedRefs.length > 0
          ? `Webhook (${refLabel}): ${totalQueued} antrean HPP, ${totalNewProducts} produk baru.`
          : `Event webhook (${eventLabel}) belum cocok (${rawText.slice(0, 380)}).`,
    });

    return jsonResponse(200, {
      ok: true,
      events: eventLabel,
      references: processedRefs,
      queuedCount: totalQueued,
      newProductsCount: totalNewProducts,
      logInserted: logError === null,
      logError,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Internal webhook error';
    await logEvent({
      trigger_source: 'WEBHOOK',
      event_type: 'ERROR',
      status: 'ERROR',
      summary: msg,
    });
    return jsonResponse(500, { error: msg });
  }
});
