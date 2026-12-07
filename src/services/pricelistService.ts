import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type {
  Branch,
  Category,
  CategoryTierMarginRow,
  ChannelMarkups,
  HppChangeRequest,
  HppChangeSource,
  PricelistPayload,
  PricelistProduct,
  Profile,
  QtyTier,
  UserRole,
} from '../types/pricing';
import { calculateTierPrices } from '../utils/pricing';

// ============================================================================
// SAFE LOCAL PREVIEW STORE (hanya aktif bila VITE_SUPABASE_URL belum diisi)
// Menggunakan data contoh non-rahasia untuk simulasi UI sebelum koneksi Supabase.
// ============================================================================
interface DemoStore {
  branches: Branch[];
  profiles: Profile[];
  categories: Category[];
  tiers: QtyTier[];
  margins: CategoryTierMarginRow[];
  markups: ChannelMarkups;
  products: Array<{
    id: string;
    kode_barang: string;
    nama_produk: string;
    category_id: string;
    satuan: string;
    hpp_beli: number;
    ongkir_override_rp: number | null;
    is_active: boolean;
  }>;
  requests: HppChangeRequest[];
}

function createInitialDemoStore(): DemoStore {
  const branches: Branch[] = [
    { id: 'br-pusat', name: 'PUSAT', is_active: true },
    { id: 'br-smg', name: 'SEMARANG', is_active: true },
    { id: 'br-jgj', name: 'JOGJA', is_active: true },
  ];

  const categories: Category[] = [
    { id: 'cat-cup', name: 'CUP', default_ongkir_rp: 40, sort_order: 1 },
    { id: 'cat-lid', name: 'LID', default_ongkir_rp: 40, sort_order: 2 },
    { id: 'cat-paper', name: 'PAPPER RICE', default_ongkir_rp: 75, sort_order: 3 },
    { id: 'cat-pack', name: 'PACKAGING', default_ongkir_rp: 75, sort_order: 4 },
  ];

  const tiers: QtyTier[] = [
    { id: 't-50', min_qty: 50, label: '50 Pcs', sort_order: 1 },
    { id: 't-100', min_qty: 100, label: '100 Pcs', sort_order: 2 },
    { id: 't-250', min_qty: 250, label: '250 Pcs', sort_order: 3 },
    { id: 't-500', min_qty: 500, label: '500 Pcs', sort_order: 4 },
    { id: 't-1000', min_qty: 1000, label: '1.000 Pcs', sort_order: 5 },
    { id: 't-3000', min_qty: 3000, label: '3.000 Pcs', sort_order: 6 },
    { id: 't-5000', min_qty: 5000, label: '5.000 Pcs', sort_order: 7 },
    { id: 't-10000', min_qty: 10000, label: '10.000 Pcs', sort_order: 8 },
    { id: 't-20000', min_qty: 20000, label: '20.000 Pcs', sort_order: 9 },
  ];

  const cupMargins: Record<number, number | null> = {
    50: 320,
    100: 290,
    250: 260,
    500: 230,
    1000: 210,
    3000: 160,
    5000: 140,
    10000: 130,
    20000: 120,
  };
  const lidMargins: Record<number, number | null> = {
    50: 100,
    100: 90,
    250: 80,
    500: 65,
    1000: 50,
    3000: 50,
    5000: 50,
    10000: 45,
    20000: 40,
  };
  const paperMargins: Record<number, number | null> = {
    50: 420,
    100: 390,
    250: 350,
    500: 320,
    1000: 300,
    3000: 265,
    5000: 250,
    10000: 240,
    20000: 230,
  };

  const margins: CategoryTierMarginRow[] = [];
  for (const cat of categories) {
    const map =
      cat.id === 'cat-cup' ? cupMargins : cat.id === 'cat-lid' ? lidMargins : paperMargins;
    for (const t of tiers) {
      margins.push({
        category_id: cat.id,
        tier_id: t.id,
        margin_rp: cat.id === 'cat-pack' && t.min_qty < 1000 ? null : (map[t.min_qty] ?? null),
      });
    }
  }

  const products = [
    {
      id: 'p-1',
      kode_barang: '100272',
      nama_produk: 'Contoh Cup 10 oz Oval',
      category_id: 'cat-cup',
      satuan: 'Pcs',
      hpp_beli: 290,
      ongkir_override_rp: null,
      is_active: true,
    },
    {
      id: 'p-2',
      kode_barang: '100001',
      nama_produk: 'Contoh Cup 12 oz Datar 8 gr',
      category_id: 'cat-cup',
      satuan: 'Pcs',
      hpp_beli: 425,
      ongkir_override_rp: null,
      is_active: true,
    },
    {
      id: 'p-3',
      kode_barang: '100230',
      nama_produk: 'Contoh LID 12/16 oz Klik Hitam',
      category_id: 'cat-lid',
      satuan: 'Pcs',
      hpp_beli: 457,
      ongkir_override_rp: null,
      is_active: true,
    },
    {
      id: 'p-4',
      kode_barang: '100345',
      nama_produk: 'Contoh Wrap Paper 20 x 20',
      category_id: 'cat-paper',
      satuan: 'Pcs',
      hpp_beli: 195,
      ongkir_override_rp: null,
      is_active: true,
    },
    {
      id: 'p-5',
      kode_barang: '100266',
      nama_produk: 'Contoh Standing Pouch 14 x 23',
      category_id: 'cat-pack',
      satuan: 'Pcs',
      hpp_beli: 0,
      ongkir_override_rp: null,
      is_active: true,
    },
  ];

  const profiles: Profile[] = [
    {
      id: 'u-admin',
      nama: 'Kepala Penjualan (Preview)',
      username: 'admin',
      email: 'admin@eternal.internal',
      role: 'ADMINISTRATOR',
      branch_id: 'br-pusat',
      branch_name: 'PUSAT',
      is_active: true,
    },
    {
      id: 'u-crm',
      nama: 'Tim CRM (Preview)',
      username: 'crm',
      email: 'crm@eternal.internal',
      role: 'CRM',
      branch_id: 'br-smg',
      branch_name: 'SEMARANG',
      is_active: true,
    },
    {
      id: 'u-sales',
      nama: 'Tim Sales (Preview)',
      username: 'sales',
      email: 'sales@eternal.internal',
      role: 'SALES',
      branch_id: 'br-jgj',
      branch_name: 'JOGJA',
      is_active: true,
    },
  ];

  const requests: HppChangeRequest[] = [
    {
      id: 'req-1',
      product_id: 'p-1',
      kode_barang: '100272',
      nama_produk: 'Contoh Cup 10 oz Oval',
      category_name: 'CUP',
      source: 'EXCEL_IMPORT',
      invoice_no: 'FP-2026-1201',
      invoice_date: '2026-12-05',
      supplier_name: 'PT Supplier Contoh',
      hpp_lama: 290,
      hpp_baru: 305,
      status: 'PENDING',
      notes: 'Simulasi kenaikan harga faktur pembelian terbaru',
      created_at: new Date().toISOString(),
      reviewed_at: null,
    },
  ];

  return {
    branches,
    profiles,
    categories,
    tiers,
    margins,
    markups: { CRM: 1, SALES: 2 },
    products,
    requests,
  };
}

let demoStore = createInitialDemoStore();
let demoCurrentUserId: string | null = null;

export function resetDemoStore() {
  demoStore = createInitialDemoStore();
  demoCurrentUserId = null;
}

function buildDemoPricelist(role: UserRole): PricelistPayload {
  const catMap = new Map(demoStore.categories.map((c) => [c.id, c]));
  const marginMap = new Map(
    demoStore.margins.map((m) => [`${m.category_id}:${m.tier_id}`, m.margin_rp])
  );

  const products: PricelistProduct[] = demoStore.products
    .filter((p) => role === 'ADMINISTRATOR' || (p.is_active && p.hpp_beli > 0))
    .map((p) => {
      const cat = catMap.get(p.category_id)!;
      const ongkir = p.ongkir_override_rp ?? cat.default_ongkir_rp ?? 0;
      const tierPrices = demoStore.tiers.map((t) => {
        const marginRp = marginMap.get(`${p.category_id}:${t.id}`) ?? null;
        const calc = calculateTierPrices({
          hppBeli: p.hpp_beli,
          ongkirEfektif: ongkir,
          marginRp,
          markups: demoStore.markups,
        });
        return {
          tier_id: t.id,
          min_qty: t.min_qty,
          label: t.label,
          margin_rp: role === 'ADMINISTRATOR' ? marginRp : null,
          harga_dasar: role === 'ADMINISTRATOR' ? calc.hargaDasar : null,
          harga_crm: role === 'ADMINISTRATOR' || role === 'CRM' ? calc.hargaCrm : null,
          harga_sales: role === 'ADMINISTRATOR' || role === 'SALES' ? calc.hargaSales : null,
        };
      });

      return {
        id: p.id,
        kode_barang: p.kode_barang,
        nama_produk: p.nama_produk,
        category_id: p.category_id,
        category_name: cat.name,
        satuan: p.satuan,
        is_active: p.is_active,
        hpp_beli: role === 'ADMINISTRATOR' ? p.hpp_beli : null,
        ongkir_override_rp: role === 'ADMINISTRATOR' ? p.ongkir_override_rp : null,
        ongkir_efektif_rp: role === 'ADMINISTRATOR' ? ongkir : null,
        hpp_efektif: role === 'ADMINISTRATOR' ? p.hpp_beli + ongkir : null,
        tiers: tierPrices,
      };
    });

  return {
    role,
    markups: role === 'ADMINISTRATOR' ? { ...demoStore.markups } : null,
    tiers: [...demoStore.tiers],
    categories: demoStore.categories.map((c) => ({
      ...c,
      default_ongkir_rp: role === 'ADMINISTRATOR' ? c.default_ongkir_rp : null,
    })),
    products,
  };
}

// ============================================================================
// PUBLIC SERVICE API
// ============================================================================

export async function signInWithIdentifier(identifier: string, password: string): Promise<Profile> {
  if (!isSupabaseConfigured || !supabase) {
    const clean = identifier.trim().toLowerCase();
    const found = demoStore.profiles.find(
      (p) =>
        p.is_active &&
        (p.username.toLowerCase() === clean || (p.email ?? '').toLowerCase() === clean)
    );
    if (!found || !password) {
      throw new Error('Username atau password salah. Di Mode Preview gunakan: admin / crm / sales.');
    }
    demoCurrentUserId = found.id;
    return found;
  }

  let email = identifier.trim().toLowerCase();
  if (!email.includes('@')) {
    const { data: resolved, error: resolveErr } = await supabase.rpc('resolve_login_email', {
      p_identifier: identifier,
    });
    if (resolveErr) throw new Error(resolveErr.message);
    if (!resolved) {
      throw new Error('Username tidak ditemukan atau akun nonaktif.');
    }
    email = String(resolved);
  }

  const { data: authData, error: authErr } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (authErr || !authData.user) {
    throw new Error('Username atau password salah.');
  }

  const profile = await fetchCurrentProfile();
  if (!profile || !profile.is_active) {
    await supabase.auth.signOut();
    throw new Error('Akun Anda belum aktif atau tidak terdaftar di sistem.');
  }
  return profile;
}

export async function signInWithGoogle(): Promise<void> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Login dengan Google hanya aktif setelah terhubung ke Supabase.');
  }
  const redirectTo = `${window.location.origin}${window.location.pathname}`;
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      queryParams: {
        prompt: 'select_account',
      },
    },
  });
  if (error) throw new Error(error.message);
}

export async function signOut(): Promise<void> {
  if (!isSupabaseConfigured || !supabase) {
    demoCurrentUserId = null;
    return;
  }
  await supabase.auth.signOut();
}

export interface AuthSessionResult {
  profile: Profile | null;
  rejectedReason: string | null;
}

export async function checkCurrentSession(): Promise<AuthSessionResult> {
  if (!isSupabaseConfigured || !supabase) {
    if (!demoCurrentUserId) return { profile: null, rejectedReason: null };
    const found = demoStore.profiles.find((p) => p.id === demoCurrentUserId && p.is_active) ?? null;
    return { profile: found, rejectedReason: null };
  }

  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) return { profile: null, rejectedReason: null };

  const { data, error } = await supabase
    .from('profiles')
    .select('id, nama, username, email, role, branch_id, is_active, branches(name)')
    .eq('id', userData.user.id)
    .single();

  if (error || !data || !data.is_active) {
    const emailLabel = userData.user.email ? ` (${userData.user.email})` : '';
    await supabase.auth.signOut();
    return {
      profile: null,
      rejectedReason: `Akun${emailLabel} belum didaftarkan atau dinonaktifkan oleh Administrator.`,
    };
  }

  const rawBranch = (data as unknown as { branches?: { name: string } | null }).branches;
  return {
    profile: {
      id: data.id,
      nama: data.nama,
      username: data.username,
      email: data.email,
      role: data.role as UserRole,
      branch_id: data.branch_id,
      branch_name: rawBranch?.name ?? null,
      is_active: data.is_active,
    },
    rejectedReason: null,
  };
}

export async function fetchCurrentProfile(): Promise<Profile | null> {
  const res = await checkCurrentSession();
  return res.profile;
}

export async function fetchPricelist(): Promise<PricelistPayload> {
  if (!isSupabaseConfigured || !supabase) {
    const profile = await fetchCurrentProfile();
    if (!profile) throw new Error('Silakan login terlebih dahulu.');
    return buildDemoPricelist(profile.role);
  }

  const { data, error } = await supabase.rpc('get_my_pricelist');
  if (error) throw new Error(error.message);
  return data as PricelistPayload;
}

export async function fetchAdminMargins(): Promise<CategoryTierMarginRow[]> {
  if (!isSupabaseConfigured || !supabase) {
    return [...demoStore.margins];
  }
  const { data, error } = await supabase
    .from('category_tier_margins')
    .select('category_id, tier_id, margin_rp');
  if (error) throw new Error(error.message);
  return (data ?? []) as CategoryTierMarginRow[];
}

export async function saveAdminMarginConfig(params: {
  categories: Array<{ id: string; default_ongkir_rp: number }>;
  margins: CategoryTierMarginRow[];
  markups: ChannelMarkups;
}): Promise<void> {
  if (!isSupabaseConfigured || !supabase) {
    for (const c of params.categories) {
      const target = demoStore.categories.find((x) => x.id === c.id);
      if (target) target.default_ongkir_rp = c.default_ongkir_rp;
    }
    demoStore.margins = params.margins.map((m) => ({ ...m }));
    demoStore.markups = { ...params.markups };
    return;
  }

  for (const cat of params.categories) {
    const { error } = await supabase
      .from('categories')
      .update({ default_ongkir_rp: cat.default_ongkir_rp })
      .eq('id', cat.id);
    if (error) throw new Error(error.message);
  }

  const { error: marginErr } = await supabase
    .from('category_tier_margins')
    .upsert(params.margins, { onConflict: 'category_id,tier_id' });
  if (marginErr) throw new Error(marginErr.message);

  const { error: markupErr } = await supabase.from('channel_markups').upsert(
    [
      { role: 'CRM', markup_percent: params.markups.CRM },
      { role: 'SALES', markup_percent: params.markups.SALES },
    ],
    { onConflict: 'role' }
  );
  if (markupErr) throw new Error(markupErr.message);
}

export async function submitHppChangeRequests(
  items: Array<{
    product_id: string;
    source: HppChangeSource;
    hpp_lama: number;
    hpp_baru: number;
    invoice_no?: string | null;
    invoice_date?: string | null;
    supplier_name?: string | null;
    notes?: string | null;
  }>
): Promise<number> {
  if (items.length === 0) return 0;

  if (!isSupabaseConfigured || !supabase) {
    for (const it of items) {
      const prod = demoStore.products.find((p) => p.id === it.product_id);
      const cat = demoStore.categories.find((c) => c.id === prod?.category_id);
      demoStore.requests.unshift({
        id: `req-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        product_id: it.product_id,
        kode_barang: prod?.kode_barang,
        nama_produk: prod?.nama_produk,
        category_name: cat?.name,
        source: it.source,
        invoice_no: it.invoice_no ?? null,
        invoice_date: it.invoice_date ?? null,
        supplier_name: it.supplier_name ?? null,
        hpp_lama: it.hpp_lama,
        hpp_baru: it.hpp_baru,
        status: 'PENDING',
        notes: it.notes ?? null,
        created_at: new Date().toISOString(),
        reviewed_at: null,
      });
    }
    return items.length;
  }

  const { data: userData } = await supabase.auth.getUser();
  const rows = items.map((it) => ({
    product_id: it.product_id,
    source: it.source,
    hpp_lama: it.hpp_lama,
    hpp_baru: it.hpp_baru,
    invoice_no: it.invoice_no ?? null,
    invoice_date: it.invoice_date ?? null,
    supplier_name: it.supplier_name ?? null,
    notes: it.notes ?? null,
    requested_by: userData.user?.id ?? null,
  }));

  const { error } = await supabase.from('hpp_change_requests').insert(rows);
  if (error) throw new Error(error.message);
  return rows.length;
}

export async function fetchHppChangeRequests(): Promise<HppChangeRequest[]> {
  if (!isSupabaseConfigured || !supabase) {
    return [...demoStore.requests];
  }

  const { data, error } = await supabase
    .from('hpp_change_requests')
    .select(
      'id, product_id, source, invoice_no, invoice_date, supplier_name, hpp_lama, hpp_baru, status, notes, created_at, reviewed_at, products(kode_barang, nama_produk, categories(name))'
    )
    .order('created_at', { ascending: false })
    .range(0, 199);

  if (error) throw new Error(error.message);

  return (data ?? []).map((row) => {
    const prod = (
      row as unknown as {
        products?: { kode_barang: string; nama_produk: string; categories?: { name: string } | null } | null;
      }
    ).products;
    return {
      id: row.id,
      product_id: row.product_id,
      kode_barang: prod?.kode_barang,
      nama_produk: prod?.nama_produk,
      category_name: prod?.categories?.name,
      source: row.source as HppChangeSource,
      invoice_no: row.invoice_no,
      invoice_date: row.invoice_date,
      supplier_name: row.supplier_name,
      hpp_lama: Number(row.hpp_lama),
      hpp_baru: Number(row.hpp_baru),
      status: row.status as HppChangeRequest['status'],
      notes: row.notes,
      created_at: row.created_at,
      reviewed_at: row.reviewed_at,
    };
  });
}

export async function decideHppChangeRequest(
  requestId: string,
  decision: 'APPROVE' | 'REJECT',
  notes?: string
): Promise<void> {
  if (!isSupabaseConfigured || !supabase) {
    const req = demoStore.requests.find((r) => r.id === requestId);
    if (!req || req.status !== 'PENDING') throw new Error('Pengajuan tidak valid.');
    req.status = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    req.reviewed_at = new Date().toISOString();
    if (notes) req.notes = notes;
    if (decision === 'APPROVE') {
      const prod = demoStore.products.find((p) => p.id === req.product_id);
      if (prod) prod.hpp_beli = req.hpp_baru;
    }
    return;
  }

  const rpcName = decision === 'APPROVE' ? 'approve_hpp_change' : 'reject_hpp_change';
  const { error } = await supabase.rpc(rpcName, {
    p_request_id: requestId,
    p_notes: notes ?? null,
  });
  if (error) throw new Error(error.message);
}

export async function saveProductDetails(params: {
  id?: string;
  kode_barang: string;
  nama_produk: string;
  category_id: string;
  satuan: string;
  hpp_beli?: number;
  ongkir_override_rp: number | null;
  is_active: boolean;
}): Promise<void> {
  if (!isSupabaseConfigured || !supabase) {
    if (params.id) {
      const target = demoStore.products.find((p) => p.id === params.id);
      if (!target) throw new Error('Produk tidak ditemukan.');
      target.kode_barang = params.kode_barang;
      target.nama_produk = params.nama_produk;
      target.category_id = params.category_id;
      target.satuan = params.satuan;
      target.ongkir_override_rp = params.ongkir_override_rp;
      target.is_active = params.is_active;
    } else {
      demoStore.products.push({
        id: `p-${Date.now()}`,
        kode_barang: params.kode_barang,
        nama_produk: params.nama_produk,
        category_id: params.category_id,
        satuan: params.satuan,
        hpp_beli: params.hpp_beli ?? 0,
        ongkir_override_rp: params.ongkir_override_rp,
        is_active: params.is_active,
      });
    }
    return;
  }

  if (params.id) {
    const { error } = await supabase
      .from('products')
      .update({
        kode_barang: params.kode_barang.trim(),
        nama_produk: params.nama_produk.trim(),
        category_id: params.category_id,
        satuan: params.satuan.trim() || 'Pcs',
        ongkir_override_rp: params.ongkir_override_rp,
        is_active: params.is_active,
      })
      .eq('id', params.id);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabase.from('products').insert({
      kode_barang: params.kode_barang.trim(),
      nama_produk: params.nama_produk.trim(),
      category_id: params.category_id,
      satuan: params.satuan.trim() || 'Pcs',
      hpp_beli: params.hpp_beli ?? 0,
      ongkir_override_rp: params.ongkir_override_rp,
      is_active: params.is_active,
    });
    if (error) throw new Error(error.message);
  }
}

export async function upsertMasterProducts(
  items: Array<{
    kode_barang: string;
    nama_produk: string;
    category_id: string;
    satuan: string;
    hpp_beli: number;
  }>
): Promise<number> {
  if (items.length === 0) return 0;

  if (!isSupabaseConfigured || !supabase) {
    for (const item of items) {
      const existing = demoStore.products.find(
        (p) => p.kode_barang.toUpperCase() === item.kode_barang.trim().toUpperCase()
      );
      if (existing) {
        existing.nama_produk = item.nama_produk.trim();
        existing.category_id = item.category_id;
        existing.satuan = item.satuan.trim() || 'Pcs';
        existing.hpp_beli = item.hpp_beli;
      } else {
        demoStore.products.push({
          id: `p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kode_barang: item.kode_barang.trim(),
          nama_produk: item.nama_produk.trim(),
          category_id: item.category_id,
          satuan: item.satuan.trim() || 'Pcs',
          hpp_beli: item.hpp_beli,
          ongkir_override_rp: null,
          is_active: true,
        });
      }
    }
    return items.length;
  }

  const rows = items.map((item) => ({
    kode_barang: item.kode_barang.trim(),
    nama_produk: item.nama_produk.trim(),
    category_id: item.category_id,
    satuan: item.satuan.trim() || 'Pcs',
    hpp_beli: item.hpp_beli,
    is_active: true,
  }));

  const { error } = await supabase
    .from('products')
    .upsert(rows, { onConflict: 'kode_barang' });
  if (error) throw new Error(error.message);
  return rows.length;
}

export async function fetchBranches(): Promise<Branch[]> {
  if (!isSupabaseConfigured || !supabase) {
    return [...demoStore.branches];
  }
  const { data, error } = await supabase
    .from('branches')
    .select('id, name, is_active')
    .order('name');
  if (error) throw new Error(error.message);
  return (data ?? []) as Branch[];
}

export async function createBranch(name: string): Promise<Branch> {
  const clean = name.trim().toUpperCase();
  if (!clean) throw new Error('Nama cabang wajib diisi.');

  if (!isSupabaseConfigured || !supabase) {
    const existing = demoStore.branches.find((b) => b.name === clean);
    if (existing) throw new Error('Cabang sudah ada.');
    const created: Branch = { id: `br-${Date.now()}`, name: clean, is_active: true };
    demoStore.branches.push(created);
    return created;
  }

  const { data, error } = await supabase
    .from('branches')
    .insert({ name: clean })
    .select('id, name, is_active')
    .single();
  if (error) throw new Error(error.message);
  return data as Branch;
}

export async function fetchTeamProfiles(): Promise<Profile[]> {
  if (!isSupabaseConfigured || !supabase) {
    return demoStore.profiles.map((p) => ({
      ...p,
      branch_name: demoStore.branches.find((b) => b.id === p.branch_id)?.name ?? null,
    }));
  }

  const { data, error } = await supabase
    .from('profiles')
    .select('id, nama, username, email, role, branch_id, is_active, branches(name)')
    .order('role')
    .order('nama');

  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => {
    const rawBranch = (row as unknown as { branches?: { name: string } | null }).branches;
    return {
      id: row.id,
      nama: row.nama,
      username: row.username,
      email: row.email,
      role: row.role as UserRole,
      branch_id: row.branch_id,
      branch_name: rawBranch?.name ?? null,
      is_active: row.is_active,
    };
  });
}

export async function createTeamMember(params: {
  nama: string;
  username: string;
  email?: string;
  password?: string;
  role: UserRole;
  branch_id: string | null;
}): Promise<void> {
  if (!isSupabaseConfigured || !supabase) {
    const cleanUser = params.username.trim().toLowerCase();
    if (demoStore.profiles.some((p) => p.username.toLowerCase() === cleanUser)) {
      throw new Error('Username sudah digunakan.');
    }
    demoStore.profiles.push({
      id: `u-${Date.now()}`,
      nama: params.nama.trim(),
      username: cleanUser,
      email: params.email?.trim() || `${cleanUser}@eternal.internal`,
      role: params.role,
      branch_id: params.branch_id,
      is_active: true,
    });
    return;
  }

  const { data, error } = await supabase.functions.invoke('manage-users', {
    body: {
      action: 'create_user',
      nama: params.nama,
      username: params.username,
      email: params.email,
      password: params.password,
      role: params.role,
      branch_id: params.branch_id,
    },
  });

  if (error) throw new Error(error.message);
  if (data?.error) throw new Error(String(data.error));
}

export async function updateTeamMember(params: {
  user_id: string;
  nama?: string;
  username?: string;
  email?: string | null;
  role?: UserRole;
  branch_id?: string | null;
  is_active?: boolean;
  password?: string;
}): Promise<void> {
  if (!isSupabaseConfigured || !supabase) {
    const target = demoStore.profiles.find((p) => p.id === params.user_id);
    if (!target) throw new Error('User tidak ditemukan.');
    if (params.nama !== undefined) {
      const cleanNama = params.nama.trim();
      if (!cleanNama) throw new Error('Nama lengkap tidak boleh kosong.');
      target.nama = cleanNama;
    }
    if (params.username !== undefined) {
      const cleanUsername = params.username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
      if (!cleanUsername) throw new Error('Username tidak valid.');
      target.username = cleanUsername;
    }
    if (params.email !== undefined) {
      const cleanEmail = (params.email ?? '').trim().toLowerCase();
      if (cleanEmail && !cleanEmail.includes('@')) throw new Error('Format email tidak valid.');
      target.email = cleanEmail || `${target.username}@eternal.internal`;
    }
    if (params.role !== undefined) target.role = params.role;
    if (params.branch_id !== undefined) {
      target.branch_id = params.branch_id;
      const foundBranch = demoStore.branches.find((b) => b.id === params.branch_id);
      target.branch_name = foundBranch?.name ?? null;
    }
    if (params.is_active !== undefined) target.is_active = params.is_active;
    return;
  }

  const { data, error } = await supabase.functions.invoke('manage-users', {
    body: {
      action: 'update_user',
      ...params,
    },
  });

  if (error) throw new Error(error.message);
  if (data?.error) throw new Error(String(data.error));
}
