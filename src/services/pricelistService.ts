import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type {
  AccurateCategoryMapping,
  AccurateSecretStatus,
  AccurateSupplierSyncResult,
  AccurateSyncPreview,
  AccurateWebhookLog,
  AppRole,
  Branch,
  BufferMode,
  Category,
  CategoryTierMarginRow,
  ChannelMarkups,
  HppChangeRequest,
  HppChangeSource,
  MinStockBasis,
  PricelistPayload,
  PricelistProduct,
  ProductStockProfile,
  ProductSupplierPrice,
  Profile,
  PurchasingSettings,
  PurchasingStockWorkspace,
  QtyTier,
  RolePermissions,
  StockAnalyticsSyncResult,
  StockApplyMode,
  StockMoveType,
  StockSyncResult,
  UserRole,
} from '../types/pricing';
import { calculateTierPrices, ceilRupiah, formatNumber } from '../utils/pricing';
import { computeFormulaRecommendation } from '../utils/purchasing';

const DEFAULT_ROLE_PERMISSIONS: Record<string, RolePermissions> = {
  ADMINISTRATOR: {
    code: 'ADMINISTRATOR',
    label: 'Administrator',
    can_view_hpp: true,
    can_edit_hpp: true,
    can_view_crm_price: true,
    can_view_sales_price: true,
    can_manage_margins: true,
    can_manage_team: true,
    can_view_stock: true,
    can_manage_stock: true,
    can_view_supplier_prices: true,
  },
  KEPALA_PENJUALAN: {
    code: 'KEPALA_PENJUALAN',
    label: 'Kepala Penjualan',
    can_view_hpp: true,
    can_edit_hpp: true,
    can_view_crm_price: true,
    can_view_sales_price: true,
    can_manage_margins: true,
    can_manage_team: false,
    can_view_stock: true,
    can_manage_stock: false,
    can_view_supplier_prices: false,
  },
  PEMBELIAN: {
    code: 'PEMBELIAN',
    label: 'Tim Pembelian',
    can_view_hpp: false,
    can_edit_hpp: false,
    can_view_crm_price: false,
    can_view_sales_price: false,
    can_manage_margins: false,
    can_manage_team: false,
    can_view_stock: true,
    can_manage_stock: true,
    can_view_supplier_prices: true,
  },
  CRM: {
    code: 'CRM',
    label: 'Tim CRM',
    can_view_hpp: false,
    can_edit_hpp: false,
    can_view_crm_price: true,
    can_view_sales_price: false,
    can_manage_margins: false,
    can_manage_team: false,
    can_view_stock: false,
    can_manage_stock: false,
    can_view_supplier_prices: false,
  },
  SALES: {
    code: 'SALES',
    label: 'Tim Sales',
    can_view_hpp: false,
    can_edit_hpp: false,
    can_view_crm_price: false,
    can_view_sales_price: true,
    can_manage_margins: false,
    can_manage_team: false,
    can_view_stock: false,
    can_manage_stock: false,
    can_view_supplier_prices: false,
  },
};

export function fallbackPermissionsForRole(role: UserRole): RolePermissions {
  return (
    DEFAULT_ROLE_PERMISSIONS[role] ?? {
      code: role,
      label: role,
      can_view_hpp: false,
      can_edit_hpp: false,
      can_view_crm_price: false,
      can_view_sales_price: false,
      can_manage_margins: false,
      can_manage_team: false,
      can_view_stock: false,
      can_manage_stock: false,
      can_view_supplier_prices: false,
    }
  );
}

// ============================================================================
// SAFE LOCAL PREVIEW STORE (hanya aktif bila VITE_SUPABASE_URL belum diisi)
// Menggunakan data contoh non-rahasia untuk simulasi UI sebelum koneksi Supabase.
// ============================================================================
interface DemoStore {
  branches: Branch[];
  appRoles: AppRole[];
  profiles: Profile[];
  categories: Category[];
  accurateMappings: AccurateCategoryMapping[];
  tiers: QtyTier[];
  margins: CategoryTierMarginRow[];
  markups: ChannelMarkups;
  jasaScreenRp: number;
  products: Array<{
    id: string;
    kode_barang: string;
    nama_produk: string;
    category_id: string;
    satuan: string;
    hpp_beli: number;
    nilai_satuan_accurate: number;
    penyesuaian_pasar_rp: number;
    konversi_satuan: number;
    accurate_item_id: number | null;
    accurate_category_name: string | null;
    hpp_source: string;
    ongkir_override_rp: number | null;
    is_active: boolean;
  }>;
  requests: HppChangeRequest[];
  supplierPrices: ProductSupplierPrice[];
  purchasingSettings: PurchasingSettings;
  stockProfiles: Record<
    string,
    Omit<
      ProductStockProfile,
      | 'product_id'
      | 'kode_barang'
      | 'nama_produk'
      | 'category_id'
      | 'category_name'
      | 'satuan'
      | 'best_supplier_name'
      | 'best_supplier_price'
      | 'best_supplier_date'
      | 'best_supplier_invoice'
      | 'supplier_count'
    >
  >;
}

function createInitialDemoStore(): DemoStore {
  const branches: Branch[] = [
    { id: 'br-pusat', name: 'PUSAT', is_active: true },
    { id: 'br-smg', name: 'SEMARANG', is_active: true },
    { id: 'br-jgj', name: 'JOGJA', is_active: true },
  ];

  const categories: Category[] = [
    { id: 'cat-cup', name: 'CUP', default_ongkir_rp: 40, polos_margin_rp: 100, sort_order: 1 },
    { id: 'cat-lid', name: 'LID', default_ongkir_rp: 40, polos_margin_rp: 50, sort_order: 2 },
    { id: 'cat-paper', name: 'PAPPER RICE / WRAP', default_ongkir_rp: 75, polos_margin_rp: 150, sort_order: 3 },
    { id: 'cat-pack', name: 'PACKAGING', default_ongkir_rp: 75, polos_margin_rp: null, sort_order: 4 },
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
      nilai_satuan_accurate: 285,
      penyesuaian_pasar_rp: 0,
      konversi_satuan: 1,
      accurate_item_id: null,
      accurate_category_name: 'GELAS CUP',
      hpp_source: 'MANUAL',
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
      nilai_satuan_accurate: 420,
      penyesuaian_pasar_rp: 0,
      konversi_satuan: 1,
      accurate_item_id: null,
      accurate_category_name: 'GELAS CUP',
      hpp_source: 'MANUAL',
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
      nilai_satuan_accurate: 450,
      penyesuaian_pasar_rp: 0,
      konversi_satuan: 1,
      accurate_item_id: null,
      accurate_category_name: 'TUTUP LID',
      hpp_source: 'MANUAL',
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
      nilai_satuan_accurate: 190,
      penyesuaian_pasar_rp: 0,
      konversi_satuan: 1,
      accurate_item_id: null,
      accurate_category_name: 'PAPER',
      hpp_source: 'MANUAL',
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
      nilai_satuan_accurate: 245,
      penyesuaian_pasar_rp: 0,
      konversi_satuan: 1,
      accurate_item_id: null,
      accurate_category_name: 'PACKAGING',
      hpp_source: 'MANUAL',
      ongkir_override_rp: null,
      is_active: true,
    },
  ];

  const appRoles: AppRole[] = [
    { ...DEFAULT_ROLE_PERMISSIONS.ADMINISTRATOR, description: 'Akses penuh seluruh sistem', is_system: true },
    { ...DEFAULT_ROLE_PERMISSIONS.KEPALA_PENJUALAN, description: 'Lihat HPP, CRM & Sales (read-only)', is_system: true },
    { ...DEFAULT_ROLE_PERMISSIONS.CRM, description: 'Hanya lihat harga CRM', is_system: true },
    { ...DEFAULT_ROLE_PERMISSIONS.SALES, description: 'Hanya lihat harga Sales', is_system: true },
  ];

  const accurateMappings: AccurateCategoryMapping[] = [
    { accurate_category_name: 'GELAS CUP', accurate_category_id: 1, target_category_id: 'cat-cup', action: 'MAP', item_count: 2 },
    { accurate_category_name: 'TUTUP LID', accurate_category_id: 2, target_category_id: 'cat-lid', action: 'MAP', item_count: 1 },
    { accurate_category_name: 'PAPPER RICE / WRAP', accurate_category_id: 3, target_category_id: 'cat-paper', action: 'MAP', item_count: 1 },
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
      id: 'u-kepala',
      nama: 'Supervisor Penjualan (Preview)',
      username: 'kepala',
      email: 'kepala@eternal.internal',
      role: 'KEPALA_PENJUALAN',
      branch_id: 'br-pusat',
      branch_name: 'PUSAT',
      is_active: true,
    },
    {
      id: 'u-pembelian',
      nama: 'Tim Pembelian (Preview)',
      username: 'pembelian',
      email: 'pembelian@eternal.internal',
      role: 'PEMBELIAN',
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
      invoice_date: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }),
      supplier_name: 'PT Supplier Contoh',
      hpp_lama: 290,
      hpp_baru: 305,
      status: 'PENDING',
      notes: 'Simulasi kenaikan harga faktur pembelian terbaru',
      created_at: new Date().toISOString(),
      reviewed_at: null,
    },
  ];

  const supplierPrices: ProductSupplierPrice[] = [];
  if (products[0]) {
    supplierPrices.push(
      {
        id: 'psp-1',
        product_id: products[0].id,
        supplier_key: 'PT NUR CIPTA ABADI',
        supplier_name: 'PT NUR CIPTA ABADI',
        unit_price: 410,
        invoice_no: 'PI.2026.12.0011',
        invoice_date: '2026-12-18',
        notes: 'Faktur 1.000 Pcs @ Rp 410/Pcs',
        source: 'ACCURATE_API',
        updated_at: new Date().toISOString(),
      },
      {
        id: 'psp-2',
        product_id: products[0].id,
        supplier_key: 'TOKO 60',
        supplier_name: 'TOKO 60',
        unit_price: 500,
        invoice_no: 'PI.2026.12.0004',
        invoice_date: '2026-12-10',
        notes: 'Faktur 500 Pcs @ Rp 499,50 → bulat Rp 500/Pcs (incl. alokasi biaya +Rp 15,50)',
        source: 'ACCURATE_API',
        updated_at: new Date().toISOString(),
      }
    );
  }
  if (products[1]) {
    supplierPrices.push(
      {
        id: 'psp-3',
        product_id: products[1].id,
        supplier_key: 'PT NUR CIPTA ABADI',
        supplier_name: 'PT NUR CIPTA ABADI',
        unit_price: 440,
        invoice_no: 'PI.2026.12.0015',
        invoice_date: '2026-12-20',
        notes: 'Faktur 1.000 Pcs @ Rp 440/Pcs',
        source: 'ACCURATE_API',
        updated_at: new Date().toISOString(),
      },
      {
        id: 'psp-4',
        product_id: products[1].id,
        supplier_key: 'CV BERKAH SINAR ABADI',
        supplier_name: 'CV BERKAH SINAR ABADI',
        unit_price: 450,
        invoice_no: 'PI.2026.11.0089',
        invoice_date: '2026-11-28',
        notes: 'Faktur 500 Pcs @ Rp 450/Pcs',
        source: 'ACCURATE_API',
        updated_at: new Date().toISOString(),
      }
    );
  }

  const purchasingSettings: PurchasingSettings = {
    analysis_months: 6,
    super_fast_monthly_min: 70000,
    fast_monthly_min: 30000,
    medium_monthly_min: 20000,
    slow_rutin_min_months: 4,
    dead_stock_days: 90,
    target_buffer_days: 15,
    buffer_mode: 'TIERED',
    min_stock_basis: 'MAX_AVG_LAST',
    apply_mode: 'OPTIONAL',
    last_stock_sync_at: new Date().toISOString(),
    last_analytics_sync_at: new Date().toISOString(),
  };

  const stockProfiles: DemoStore['stockProfiles'] = {};
  if (products[0]) {
    stockProfiles[products[0].id] = {
      jogja_stock: 1800,
      semarang_stock: 2000,
      transit_stock: 0,
      total_stock: 3800,
      available_to_sell: 3800,
      jogja_min_stock: 5000,
      semarang_min_stock: 5000,
      move_type: 'SUPER_FAST',
      locked_manual: false,
      period_months: 6,
      period_start_date: '2026-07-01',
      period_end_date: '2026-12-31',
      qty_in_period: 540000,
      qty_out_raw_period: 495000,
      transfer_out_period: 0,
      net_out_period: 495000,
      avg_monthly_out: 82500,
      last_month_out: 88800,
      last_month_jogja_out: 49800,
      last_month_semarang_out: 39000,
      last_month_label: 'Des 2026',
      max_avg_or_last_out: 88800,
      jogja_out_monthly: 46500,
      semarang_out_monthly: 36000,
      active_months_count: 6,
      days_since_last_out: 1,
      recommended_move_type: 'SUPER_FAST',
      recommended_jogja_min: 25000,
      recommended_semarang_min: 19500,
      stock_synced_at: new Date().toISOString(),
      analytics_synced_at: new Date().toISOString(),
    };
  }
  if (products[1]) {
    stockProfiles[products[1].id] = {
      jogja_stock: 1500,
      semarang_stock: 18500,
      transit_stock: 0,
      total_stock: 20000,
      available_to_sell: 20000,
      jogja_min_stock: 5000,
      semarang_min_stock: 4000,
      move_type: 'SUPER_FAST',
      locked_manual: false,
      period_months: 6,
      period_start_date: '2026-07-01',
      period_end_date: '2026-12-31',
      qty_in_period: 1300000,
      qty_out_raw_period: 1122000,
      transfer_out_period: 0,
      net_out_period: 1122000,
      avg_monthly_out: 187000,
      last_month_out: 211066,
      last_month_jogja_out: 115000,
      last_month_semarang_out: 96066,
      last_month_label: 'Des 2026',
      max_avg_or_last_out: 211066,
      jogja_out_monthly: 102000,
      semarang_out_monthly: 85000,
      active_months_count: 6,
      days_since_last_out: 1,
      recommended_move_type: 'SUPER_FAST',
      recommended_jogja_min: 57500,
      recommended_semarang_min: 48500,
      stock_synced_at: new Date().toISOString(),
      analytics_synced_at: new Date().toISOString(),
    };
  }
  if (products[2]) {
    stockProfiles[products[2].id] = {
      jogja_stock: 12000,
      semarang_stock: 800,
      transit_stock: 1000,
      total_stock: 12800,
      available_to_sell: 12800,
      jogja_min_stock: 4000,
      semarang_min_stock: 4000,
      move_type: 'FAST',
      locked_manual: true,
      period_months: 6,
      period_start_date: '2026-07-01',
      period_end_date: '2026-12-31',
      qty_in_period: 250000,
      qty_out_raw_period: 210000,
      transfer_out_period: 0,
      net_out_period: 210000,
      avg_monthly_out: 35000,
      last_month_out: 39000,
      last_month_jogja_out: 24000,
      last_month_semarang_out: 15000,
      last_month_label: 'Des 2026',
      max_avg_or_last_out: 39000,
      jogja_out_monthly: 21000,
      semarang_out_monthly: 14000,
      active_months_count: 6,
      days_since_last_out: 2,
      recommended_move_type: 'FAST',
      recommended_jogja_min: 12000,
      recommended_semarang_min: 7500,
      stock_synced_at: new Date().toISOString(),
      analytics_synced_at: new Date().toISOString(),
    };
  }

  return {
    branches,
    appRoles,
    profiles,
    categories,
    accurateMappings,
    tiers,
    margins,
    markups: { CRM: 1, SALES: 2 },
    jasaScreenRp: 60000,
    products,
    requests,
    supplierPrices,
    purchasingSettings,
    stockProfiles,
  };
}

let demoStore = createInitialDemoStore();
let demoCurrentUserId: string | null = null;

export function resetDemoStore() {
  demoStore = createInitialDemoStore();
  demoCurrentUserId = null;
}

function buildDemoPricelist(role: UserRole): PricelistPayload {
  const perms: RolePermissions =
    demoStore.appRoles.find((r) => r.code === role) ?? fallbackPermissionsForRole(role);
  const catMap = new Map(demoStore.categories.map((c) => [c.id, c]));
  const marginMap = new Map(
    demoStore.margins.map((m) => [`${m.category_id}:${m.tier_id}`, m.margin_rp])
  );

  const products: PricelistProduct[] = demoStore.products
    .filter(
      (p) =>
        perms.can_edit_hpp ||
        (p.is_active && (p.hpp_beli + p.penyesuaian_pasar_rp > 0 || perms.can_view_hpp))
    )
    .map((p) => {
      const cat = catMap.get(p.category_id)!;
      const ongkir = p.ongkir_override_rp ?? cat.default_ongkir_rp ?? 0;
      const tierPrices = demoStore.tiers.map((t) => {
        const marginRp = marginMap.get(`${p.category_id}:${t.id}`) ?? null;
        const calc = calculateTierPrices({
          hppBeli: p.hpp_beli,
          penyesuaianPasarRp: p.penyesuaian_pasar_rp,
          ongkirEfektif: ongkir,
          marginRp,
          markups: demoStore.markups,
        });
        return {
          tier_id: t.id,
          min_qty: t.min_qty,
          label: t.label,
          margin_rp: perms.can_view_hpp ? marginRp : null,
          harga_dasar: perms.can_view_hpp ? calc.hargaDasar : null,
          harga_crm: perms.can_view_crm_price ? calc.hargaCrm : null,
          harga_sales: perms.can_view_sales_price ? calc.hargaSales : null,
        };
      });

      const hppEfektif = Math.max(0, p.hpp_beli + p.penyesuaian_pasar_rp + ongkir);
      const polosMargin = cat.polos_margin_rp ?? null;
      const polosCalc = calculateTierPrices({
        hppBeli: p.hpp_beli,
        penyesuaianPasarRp: p.penyesuaian_pasar_rp,
        ongkirEfektif: ongkir,
        marginRp: polosMargin,
        markups: demoStore.markups,
      });

      return {
        id: p.id,
        kode_barang: p.kode_barang,
        nama_produk: p.nama_produk,
        category_id: p.category_id,
        category_name: cat.name,
        satuan: p.satuan,
        is_active: p.is_active,
        hpp_beli: perms.can_view_hpp ? p.hpp_beli : null,
        nilai_satuan_accurate: perms.can_view_hpp ? p.nilai_satuan_accurate : null,
        penyesuaian_pasar_rp: perms.can_view_hpp ? p.penyesuaian_pasar_rp : null,
        konversi_satuan: perms.can_view_hpp ? p.konversi_satuan : null,
        accurate_item_id: perms.can_view_hpp ? p.accurate_item_id : null,
        accurate_category_name: perms.can_view_hpp ? p.accurate_category_name : null,
        hpp_source: perms.can_view_hpp ? p.hpp_source : null,
        ongkir_override_rp: perms.can_view_hpp ? p.ongkir_override_rp : null,
        ongkir_efektif_rp: perms.can_view_hpp ? ongkir : null,
        hpp_efektif: perms.can_view_hpp ? hppEfektif : null,
        polos_margin_rp: perms.can_view_hpp ? polosMargin : null,
        polos_harga_dasar: perms.can_view_hpp ? polosCalc.hargaDasar : null,
        polos_harga_crm: perms.can_view_crm_price ? polosCalc.hargaCrm : null,
        polos_harga_sales: perms.can_view_sales_price ? polosCalc.hargaSales : null,
        tiers: tierPrices,
      };
    });

  return {
    role,
    permissions: perms,
    markups: perms.can_manage_margins ? { ...demoStore.markups } : null,
    jasa_screen_rp: demoStore.jasaScreenRp,
    tiers: [...demoStore.tiers],
    categories: demoStore.categories.map((c) => ({
      ...c,
      default_ongkir_rp: perms.can_view_hpp ? c.default_ongkir_rp : null,
      polos_margin_rp: perms.can_view_hpp ? (c.polos_margin_rp ?? null) : null,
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
  const { data: rolePerm } = await supabase
    .from('app_roles')
    .select(
      'code, label, can_view_hpp, can_edit_hpp, can_view_crm_price, can_view_sales_price, can_manage_margins, can_manage_team, can_view_stock, can_manage_stock, can_view_supplier_prices'
    )
    .eq('code', data.role)
    .maybeSingle();

  const fallbackPerms = fallbackPermissionsForRole(data.role);
  const resolvedPermissions: RolePermissions = rolePerm
    ? {
        ...fallbackPerms,
        ...(rolePerm as RolePermissions),
        can_view_stock: Boolean(
          (rolePerm as RolePermissions).can_view_stock ?? fallbackPerms.can_view_stock
        ),
        can_manage_stock: Boolean(
          (rolePerm as RolePermissions).can_manage_stock ?? fallbackPerms.can_manage_stock
        ),
        can_view_supplier_prices: Boolean(
          (rolePerm as RolePermissions).can_view_supplier_prices ??
            fallbackPerms.can_view_supplier_prices
        ),
      }
    : fallbackPerms;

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
      permissions: resolvedPermissions,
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
  categories: Array<{ id: string; default_ongkir_rp: number; polos_margin_rp: number | null }>;
  margins: CategoryTierMarginRow[];
  markups: ChannelMarkups;
  jasa_screen_rp?: number;
}): Promise<void> {
  const cleanJasaScreen =
    params.jasa_screen_rp !== undefined && Number.isFinite(params.jasa_screen_rp)
      ? Math.max(0, params.jasa_screen_rp)
      : undefined;

  if (!isSupabaseConfigured || !supabase) {
    for (const c of params.categories) {
      const target = demoStore.categories.find((x) => x.id === c.id);
      if (target) {
        target.default_ongkir_rp = c.default_ongkir_rp;
        target.polos_margin_rp = c.polos_margin_rp;
      }
    }
    demoStore.margins = params.margins.map((m) => ({ ...m }));
    demoStore.markups = { ...params.markups };
    if (cleanJasaScreen !== undefined) {
      demoStore.jasaScreenRp = cleanJasaScreen;
    }
    return;
  }

  for (const cat of params.categories) {
    const { error } = await supabase
      .from('categories')
      .update({
        default_ongkir_rp: cat.default_ongkir_rp,
        polos_margin_rp: cat.polos_margin_rp,
      })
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

  if (cleanJasaScreen !== undefined) {
    const { error: screenErr } = await supabase.from('app_settings').upsert(
      { key: 'jasa_screen_rp', numeric_value: cleanJasaScreen },
      { onConflict: 'key' }
    );
    if (screenErr) throw new Error(screenErr.message);
  }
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
    return demoStore.requests.map((r) => {
      const prod = demoStore.products.find((p) => p.id === r.product_id);
      return {
        ...r,
        hpp_lama: r.status === 'PENDING' && prod ? prod.hpp_beli : r.hpp_lama,
        nilai_satuan_accurate: prod
          ? ceilRupiah(prod.nilai_satuan_accurate)
          : ceilRupiah(r.nilai_satuan_accurate ?? 0),
      };
    });
  }

  const selectCols =
    'id, product_id, source, invoice_no, invoice_date, supplier_name, hpp_lama, hpp_baru, status, notes, created_at, reviewed_at, products(kode_barang, nama_produk, hpp_beli, nilai_satuan_accurate, categories(name))';

  // Ambil seluruh pengajuan PENDING tanpa batas 200 baris (paginasi 1000/halaman)
  const pendingRows: Array<Record<string, unknown>> = [];
  let offset = 0;
  while (offset < 10000) {
    const { data, error } = await supabase
      .from('hpp_change_requests')
      .select(selectCols)
      .eq('status', 'PENDING')
      .order('created_at', { ascending: false })
      .range(offset, offset + 999);
    if (error) throw new Error(error.message);
    const chunk = (data ?? []) as Array<Record<string, unknown>>;
    pendingRows.push(...chunk);
    if (chunk.length < 1000) break;
    offset += 1000;
  }

  // Ambil hingga 1.000 riwayat non-PENDING terbaru untuk tab Disetujui / Ditolak / Semua & rekapan
  const { data: historyData, error: histErr } = await supabase
    .from('hpp_change_requests')
    .select(selectCols)
    .neq('status', 'PENDING')
    .order('created_at', { ascending: false })
    .range(0, 999);
  if (histErr) throw new Error(histErr.message);

  const combined = [...pendingRows, ...((historyData ?? []) as Array<Record<string, unknown>>)];

  return combined.map((row) => {
    const prod = (
      row as unknown as {
        products?: {
          kode_barang: string;
          nama_produk: string;
          hpp_beli?: number;
          nilai_satuan_accurate?: number;
          categories?: { name: string } | null;
        } | null;
      }
    ).products;
    const reqStatus = row.status as HppChangeRequest['status'];
    const liveHppLama =
      reqStatus === 'PENDING' && prod?.hpp_beli !== undefined && prod.hpp_beli !== null
        ? Number(prod.hpp_beli)
        : Number(row.hpp_lama);
    return {
      id: String(row.id),
      product_id: String(row.product_id),
      kode_barang: prod?.kode_barang,
      nama_produk: prod?.nama_produk,
      category_name: prod?.categories?.name,
      source: row.source as HppChangeSource,
      invoice_no: (row.invoice_no as string | null) ?? null,
      invoice_date: (row.invoice_date as string | null) ?? null,
      supplier_name: (row.supplier_name as string | null) ?? null,
      hpp_lama: liveHppLama,
      hpp_baru: Number(row.hpp_baru),
      nilai_satuan_accurate:
        prod?.nilai_satuan_accurate !== undefined && prod.nilai_satuan_accurate !== null
          ? ceilRupiah(Number(prod.nilai_satuan_accurate))
          : 0,
      status: reqStatus,
      notes: (row.notes as string | null) ?? null,
      created_at: String(row.created_at),
      reviewed_at: (row.reviewed_at as string | null) ?? null,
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

function getEffectiveRequestDate(req: HppChangeRequest): string {
  if (req.invoice_date && req.invoice_date.trim().length >= 10) {
    return req.invoice_date.trim().slice(0, 10);
  }
  const parsed = new Date(req.created_at);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
  }
  return String(req.created_at).slice(0, 10);
}

function isRequestInDateScope(
  req: HppChangeRequest,
  scope?: { dateFrom?: string; dateTo?: string }
): boolean {
  const from = scope?.dateFrom?.trim() || '';
  const to = scope?.dateTo?.trim() || '';
  if (!from && !to) return true;
  const eff = getEffectiveRequestDate(req);
  if (from && eff < from) return false;
  if (to && eff > to) return false;
  return true;
}

export async function approveAllHighestHppRequests(scope?: {
  dateFrom?: string;
  dateTo?: string;
}): Promise<number> {
  if (!isSupabaseConfigured || !supabase) {
    const pendingByProd = new Map<string, HppChangeRequest[]>();
    for (const r of demoStore.requests) {
      if (r.status !== 'PENDING' || !isRequestInDateScope(r, scope)) continue;
      const list = pendingByProd.get(r.product_id) ?? [];
      list.push(r);
      pendingByProd.set(r.product_id, list);
    }
    let count = 0;
    const nowIso = new Date().toISOString();
    for (const [productId, list] of pendingByProd.entries()) {
      const normalOnly = list.filter((r) => !(r.notes && r.notes.includes('[CEK SATUAN')));
      const pool = normalOnly.length > 0 ? normalOnly : list;
      pool.sort((a, b) => b.hpp_baru - a.hpp_baru);
      const winner = pool[0];
      const prod = demoStore.products.find((p) => p.id === productId);
      const currentHpp = prod ? Number(prod.hpp_beli) : winner.hpp_lama;
      const nilaiSatuan = prod ? ceilRupiah(Number(prod.nilai_satuan_accurate ?? 0)) : ceilRupiah(winner.nilai_satuan_accurate ?? 0);
      if (currentHpp <= 0 || nilaiSatuan <= 0 || winner.hpp_baru <= currentHpp || winner.hpp_baru <= nilaiSatuan) continue;

      winner.status = 'APPROVED';
      winner.hpp_lama = currentHpp;
      winner.reviewed_at = nowIso;
      winner.notes = `${winner.notes ? `${winner.notes} • ` : ''}Disetujui (HPP Tertinggi > HPP Lama & > Nilai Satuan)`;
      if (prod) prod.hpp_beli = winner.hpp_baru;
      for (const other of list) {
        if (other.id === winner.id) continue;
        other.status = 'REJECTED';
        other.reviewed_at = nowIso;
        other.notes = `${other.notes ? `${other.notes} • ` : ''}Ditutup otomatis: kalah tinggi dari Rp ${winner.hpp_baru}`;
      }
      count += 1;
    }
    return count;
  }

  const { data, error } = await supabase.rpc('approve_all_highest_hpp', {
    p_date_from: scope?.dateFrom?.trim() || null,
    p_date_to: scope?.dateTo?.trim() || null,
  });
  if (error) throw new Error(error.message);
  return Number((data as { approved_products?: number } | null)?.approved_products ?? 0);
}

export async function rejectAllLowerHppRequests(scope?: {
  dateFrom?: string;
  dateTo?: string;
}): Promise<number> {
  if (!isSupabaseConfigured || !supabase) {
    let count = 0;
    const nowIso = new Date().toISOString();
    for (const r of demoStore.requests) {
      if (r.status !== 'PENDING' || !isRequestInDateScope(r, scope)) continue;
      const prod = demoStore.products.find((p) => p.id === r.product_id);
      const currentHpp = prod ? Number(prod.hpp_beli) : r.hpp_lama;
      if (r.hpp_baru <= currentHpp) {
        r.status = 'REJECTED';
        r.reviewed_at = nowIso;
        r.notes = `${r.notes ? `${r.notes} • ` : ''}Ditolak batch: di bawah/sama dengan HPP aktif`;
        count += 1;
      }
    }
    return count;
  }

  const { data, error } = await supabase.rpc('reject_all_lower_hpp', {
    p_date_from: scope?.dateFrom?.trim() || null,
    p_date_to: scope?.dateTo?.trim() || null,
  });
  if (error) throw new Error(error.message);
  return Number((data as { rejected_count?: number } | null)?.rejected_count ?? 0);
}

export async function approveAllLowerHppRequests(scope?: {
  dateFrom?: string;
  dateTo?: string;
}): Promise<number> {
  if (!isSupabaseConfigured || !supabase) {
    const pendingByProd = new Map<string, HppChangeRequest[]>();
    for (const r of demoStore.requests) {
      if (r.status !== 'PENDING' || !isRequestInDateScope(r, scope)) continue;
      const list = pendingByProd.get(r.product_id) ?? [];
      list.push(r);
      pendingByProd.set(r.product_id, list);
    }
    let count = 0;
    const nowIso = new Date().toISOString();
    for (const [productId, list] of pendingByProd.entries()) {
      const normalOnly = list.filter((r) => !(r.notes && r.notes.includes('[CEK SATUAN')));
      const pool = normalOnly.length > 0 ? normalOnly : list;
      pool.sort((a, b) => b.hpp_baru - a.hpp_baru);
      const winner = pool[0];
      const prod = demoStore.products.find((p) => p.id === productId);
      const currentHpp = prod ? Number(prod.hpp_beli) : winner.hpp_lama;
      const nilaiSatuan = prod ? ceilRupiah(Number(prod.nilai_satuan_accurate ?? 0)) : ceilRupiah(winner.nilai_satuan_accurate ?? 0);
      if (currentHpp <= 0 || nilaiSatuan <= 0 || winner.hpp_baru > currentHpp || winner.hpp_baru <= nilaiSatuan) continue;

      winner.status = 'APPROVED';
      winner.hpp_lama = currentHpp;
      winner.reviewed_at = nowIso;
      winner.notes = `${winner.notes ? `${winner.notes} • ` : ''}Disetujui batch (Di bawah HPP Lama, aman > Nilai Satuan)`;
      if (prod) prod.hpp_beli = winner.hpp_baru;
      for (const other of list) {
        if (other.id === winner.id) continue;
        other.status = 'REJECTED';
        other.reviewed_at = nowIso;
        other.notes = `${other.notes ? `${other.notes} • ` : ''}Ditutup otomatis: digantikan faktur terpilih Rp ${winner.hpp_baru}`;
      }
      count += 1;
    }
    return count;
  }

  const { data, error } = await supabase.rpc('approve_all_lower_hpp', {
    p_date_from: scope?.dateFrom?.trim() || null,
    p_date_to: scope?.dateTo?.trim() || null,
  });
  if (error) throw new Error(error.message);
  return Number((data as { approved_products?: number } | null)?.approved_products ?? 0);
}

export async function approveAllNewProductsHppRequests(scope?: {
  dateFrom?: string;
  dateTo?: string;
}): Promise<number> {
  if (!isSupabaseConfigured || !supabase) {
    const pendingByProd = new Map<string, HppChangeRequest[]>();
    for (const r of demoStore.requests) {
      if (r.status !== 'PENDING' || !isRequestInDateScope(r, scope)) continue;
      const list = pendingByProd.get(r.product_id) ?? [];
      list.push(r);
      pendingByProd.set(r.product_id, list);
    }
    let count = 0;
    const nowIso = new Date().toISOString();
    for (const [productId, list] of pendingByProd.entries()) {
      const normalOnly = list.filter((r) => !(r.notes && r.notes.includes('[CEK SATUAN')));
      const pool = normalOnly.length > 0 ? normalOnly : list;
      pool.sort((a, b) => b.hpp_baru - a.hpp_baru);
      const winner = pool[0];
      const prod = demoStore.products.find((p) => p.id === productId);
      const currentHpp = prod ? Number(prod.hpp_beli) : winner.hpp_lama;
      const nilaiSatuan = prod ? ceilRupiah(Number(prod.nilai_satuan_accurate ?? 0)) : ceilRupiah(winner.nilai_satuan_accurate ?? 0);
      if (currentHpp > 0 || winner.hpp_baru <= 0 || (nilaiSatuan > 0 && winner.hpp_baru <= nilaiSatuan)) {
        continue;
      }

      winner.status = 'APPROVED';
      winner.hpp_lama = 0;
      winner.reviewed_at = nowIso;
      winner.notes = `${winner.notes ? `${winner.notes} • ` : ''}Disetujui batch (Produk Baru dari HPP Rp 0)`;
      if (prod) prod.hpp_beli = winner.hpp_baru;
      for (const other of list) {
        if (other.id === winner.id) continue;
        other.status = 'REJECTED';
        other.reviewed_at = nowIso;
        other.notes = `${other.notes ? `${other.notes} • ` : ''}Ditutup otomatis: kalah tinggi dari Rp ${winner.hpp_baru}`;
      }
      count += 1;
    }
    return count;
  }

  const { data, error } = await supabase.rpc('approve_all_new_products_hpp', {
    p_date_from: scope?.dateFrom?.trim() || null,
    p_date_to: scope?.dateTo?.trim() || null,
  });
  if (error) throw new Error(error.message);
  return Number((data as { approved_products?: number } | null)?.approved_products ?? 0);
}

export async function decideSelectedHppRequests(
  requestIds: string[],
  decision: 'APPROVE' | 'REJECT',
  notes?: string
): Promise<number> {
  if (requestIds.length === 0) return 0;

  if (!isSupabaseConfigured || !supabase) {
    const idSet = new Set(requestIds);
    const nowIso = new Date().toISOString();
    const cleanNote = notes?.trim() || '';

    if (decision === 'REJECT') {
      let count = 0;
      for (const r of demoStore.requests) {
        if (r.status === 'PENDING' && idSet.has(r.id)) {
          r.status = 'REJECTED';
          r.reviewed_at = nowIso;
          if (cleanNote) r.notes = cleanNote;
          count += 1;
        }
      }
      return count;
    }

    const byProd = new Map<string, HppChangeRequest[]>();
    for (const r of demoStore.requests) {
      if (r.status === 'PENDING' && idSet.has(r.id)) {
        const list = byProd.get(r.product_id) ?? [];
        list.push(r);
        byProd.set(r.product_id, list);
      }
    }

    let approvedCount = 0;
    for (const [productId, list] of byProd.entries()) {
      const normalOnly = list.filter((r) => !(r.notes && r.notes.includes('[CEK SATUAN')));
      const pool = normalOnly.length > 0 ? normalOnly : list;
      pool.sort((a, b) => b.hpp_baru - a.hpp_baru);
      const winner = pool[0];
      const prod = demoStore.products.find((p) => p.id === productId);
      const currentHpp = prod ? Number(prod.hpp_beli) : winner.hpp_lama;

      winner.status = 'APPROVED';
      winner.hpp_lama = currentHpp;
      winner.reviewed_at = nowIso;
      if (cleanNote) winner.notes = cleanNote;
      if (prod) prod.hpp_beli = winner.hpp_baru;

      for (const r of demoStore.requests) {
        if (
          r.product_id === productId &&
          r.status === 'PENDING' &&
          r.id !== winner.id &&
          (idSet.has(r.id) || r.hpp_baru <= winner.hpp_baru)
        ) {
          r.status = 'REJECTED';
          r.reviewed_at = nowIso;
          r.notes = `${r.notes ? `${r.notes} • ` : ''}Ditutup otomatis: digantikan pilihan Rp ${winner.hpp_baru}`;
        }
      }
      approvedCount += 1;
    }
    return approvedCount;
  }

  const { data, error } = await supabase.rpc('decide_selected_hpp_requests', {
    p_request_ids: requestIds,
    p_decision: decision,
    p_notes: notes?.trim() || null,
  });
  if (error) throw new Error(error.message);
  return Number((data as { affected_count?: number } | null)?.affected_count ?? 0);
}

export async function saveProductDetails(params: {
  id?: string;
  kode_barang: string;
  nama_produk: string;
  category_id: string;
  satuan: string;
  hpp_beli?: number;
  penyesuaian_pasar_rp?: number;
  konversi_satuan?: number;
  ongkir_override_rp: number | null;
  is_active: boolean;
}): Promise<void> {
  const cleanPenyesuaian = Number(params.penyesuaian_pasar_rp ?? 0) || 0;
  const cleanKonversi = Math.max(0.0001, Number(params.konversi_satuan ?? 1) || 1);

  if (!isSupabaseConfigured || !supabase) {
    if (params.id) {
      const target = demoStore.products.find((p) => p.id === params.id);
      if (!target) throw new Error('Produk tidak ditemukan.');
      target.kode_barang = params.kode_barang;
      target.nama_produk = params.nama_produk;
      target.category_id = params.category_id;
      target.satuan = params.satuan;
      if (params.hpp_beli !== undefined) target.hpp_beli = Math.max(0, params.hpp_beli);
      target.penyesuaian_pasar_rp = cleanPenyesuaian;
      target.konversi_satuan = cleanKonversi;
      target.ongkir_override_rp = params.ongkir_override_rp;
      target.is_active = params.is_active;
    } else {
      demoStore.products.push({
        id: `p-${Date.now()}`,
        kode_barang: params.kode_barang,
        nama_produk: params.nama_produk,
        category_id: params.category_id,
        satuan: params.satuan,
        hpp_beli: Math.max(0, params.hpp_beli ?? 0),
        nilai_satuan_accurate: 0,
        penyesuaian_pasar_rp: cleanPenyesuaian,
        konversi_satuan: cleanKonversi,
        accurate_item_id: null,
        accurate_category_name: null,
        hpp_source: 'MANUAL',
        ongkir_override_rp: params.ongkir_override_rp,
        is_active: params.is_active,
      });
    }
    return;
  }

  if (params.id) {
    const patch: Record<string, unknown> = {
      kode_barang: params.kode_barang.trim(),
      nama_produk: params.nama_produk.trim(),
      category_id: params.category_id,
      satuan: params.satuan.trim() || 'Pcs',
      penyesuaian_pasar_rp: cleanPenyesuaian,
      konversi_satuan: cleanKonversi,
      ongkir_override_rp: params.ongkir_override_rp,
      is_active: params.is_active,
    };
    if (params.hpp_beli !== undefined) {
      patch.hpp_beli = Math.max(0, params.hpp_beli);
      patch.hpp_source = 'MANUAL';
    }
    const { error } = await supabase.from('products').update(patch).eq('id', params.id);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabase.from('products').insert({
      kode_barang: params.kode_barang.trim(),
      nama_produk: params.nama_produk.trim(),
      category_id: params.category_id,
      satuan: params.satuan.trim() || 'Pcs',
      hpp_beli: Math.max(0, params.hpp_beli ?? 0),
      penyesuaian_pasar_rp: cleanPenyesuaian,
      konversi_satuan: cleanKonversi,
      hpp_source: 'MANUAL',
      ongkir_override_rp: params.ongkir_override_rp,
      is_active: params.is_active,
    });
    if (error) throw new Error(error.message);
  }
}

export async function fillEmptyHppFromNilaiSatuan(productIds?: string[]): Promise<number> {
  if (!isSupabaseConfigured || !supabase) {
    let count = 0;
    const idSet = productIds && productIds.length > 0 ? new Set(productIds) : null;
    for (const prod of demoStore.products) {
      if (!prod.is_active) continue;
      if ((prod.hpp_beli ?? 0) > 0) continue;
      if (idSet && !idSet.has(prod.id)) continue;
      const nilaiSatuan = ceilRupiah(prod.nilai_satuan_accurate ?? 0);
      if (nilaiSatuan <= 0) continue;
      prod.hpp_beli = nilaiSatuan;
      prod.hpp_source = 'ACCURATE_AVG';
      count += 1;
    }
    return count;
  }

  const { data, error } = await supabase.rpc('fill_empty_hpp_from_nilai_satuan', {
    p_product_ids: productIds && productIds.length > 0 ? productIds : null,
  });
  if (error) throw new Error(error.message);
  const res = data as { updated_count?: number } | null;
  return Number(res?.updated_count ?? 0);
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
          nilai_satuan_accurate: 0,
          penyesuaian_pasar_rp: 0,
          konversi_satuan: 1,
          accurate_item_id: null,
          accurate_category_name: null,
          hpp_source: 'EXCEL_IMPORT',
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

  if (error) throw new Error(await extractInvokeErrorMessage(error));
  if (data?.error) throw new Error(String(data.error));
}

async function extractInvokeErrorMessage(error: {
  message: string;
  context?: unknown;
}): Promise<string> {
  try {
    const ctx = error.context as
      | { json?: () => Promise<{ error?: unknown; message?: unknown }>; clone?: () => Response }
      | undefined;
    if (ctx && typeof ctx.json === 'function') {
      const body = await (typeof ctx.clone === 'function' ? ctx.clone().json() : ctx.json());
      if (body?.error) return String(body.error);
      if (body?.message) return String(body.message);
    }
  } catch {
    // Abaikan jika context bukan JSON
  }
  return error.message;
}

// ============================================================================
// DYNAMIC ROLES & ACCURATE CATEGORY MAPPING / API SYNC
// ============================================================================

export async function fetchAppRoles(): Promise<AppRole[]> {
  if (!isSupabaseConfigured || !supabase) {
    return [...demoStore.appRoles];
  }

  const { data, error } = await supabase
    .from('app_roles')
    .select('*')
    .order('is_system', { ascending: false })
    .order('label');

  if (error) {
    // Fallback cleanly if migration 003 hasn't run yet
    return Object.values(DEFAULT_ROLE_PERMISSIONS).map((r) => ({
      ...r,
      description: null,
      is_system: true,
    }));
  }
  return (data ?? []) as AppRole[];
}

export async function saveAppRole(params: {
  code: string;
  label: string;
  description?: string;
  can_view_hpp: boolean;
  can_view_crm_price: boolean;
  can_view_sales_price: boolean;
}): Promise<void> {
  const cleanCode = params.code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_');
  if (!cleanCode) throw new Error('Kode role tidak valid.');

  if (!isSupabaseConfigured || !supabase) {
    const idx = demoStore.appRoles.findIndex((r) => r.code === cleanCode);
    const nextRole: AppRole = {
      code: cleanCode,
      label: params.label.trim() || cleanCode,
      description: params.description?.trim() || null,
      is_system: idx >= 0 ? demoStore.appRoles[idx].is_system : false,
      can_view_hpp: params.can_view_hpp,
      can_edit_hpp: cleanCode === 'ADMINISTRATOR',
      can_view_crm_price: params.can_view_crm_price,
      can_view_sales_price: params.can_view_sales_price,
      can_manage_margins: cleanCode === 'ADMINISTRATOR',
      can_manage_team: cleanCode === 'ADMINISTRATOR',
    };
    if (idx >= 0) demoStore.appRoles[idx] = nextRole;
    else demoStore.appRoles.push(nextRole);
    return;
  }

  const { error } = await supabase.from('app_roles').upsert(
    {
      code: cleanCode,
      label: params.label.trim() || cleanCode,
      description: params.description?.trim() || null,
      can_view_hpp: params.can_view_hpp,
      can_edit_hpp: cleanCode === 'ADMINISTRATOR',
      can_view_crm_price: params.can_view_crm_price,
      can_view_sales_price: params.can_view_sales_price,
      can_manage_margins: cleanCode === 'ADMINISTRATOR',
      can_manage_team: cleanCode === 'ADMINISTRATOR',
    },
    { onConflict: 'code' }
  );
  if (error) throw new Error(error.message);
}

export async function fetchAccurateMappings(): Promise<AccurateCategoryMapping[]> {
  if (!isSupabaseConfigured || !supabase) {
    return [...demoStore.accurateMappings];
  }
  const { data, error } = await supabase
    .from('accurate_category_mappings')
    .select('accurate_category_name, accurate_category_id, target_category_id, action, item_count')
    .order('accurate_category_name');
  if (error) return [];
  return (data ?? []) as AccurateCategoryMapping[];
}

export async function saveAccurateMapping(mapping: AccurateCategoryMapping): Promise<void> {
  if (!isSupabaseConfigured || !supabase) {
    const idx = demoStore.accurateMappings.findIndex(
      (m) => m.accurate_category_name === mapping.accurate_category_name
    );
    if (idx >= 0) demoStore.accurateMappings[idx] = mapping;
    else demoStore.accurateMappings.push(mapping);
    return;
  }
  const { error } = await supabase
    .from('accurate_category_mappings')
    .upsert(mapping, { onConflict: 'accurate_category_name' });
  if (error) throw new Error(error.message);
}

export async function fetchAccurateStatus(): Promise<AccurateSecretStatus> {
  if (!isSupabaseConfigured || !supabase) {
    return {
      ready: false,
      hasClientId: false,
      hasClientSecret: false,
      hasRefreshToken: false,
      hasDirectToken: false,
      hasDbId: false,
      missing: ['ACCURATE_API_TOKEN', 'ACCURATE_SIGNATURE_SECRET'],
    };
  }
  const { data, error } = await supabase.functions.invoke('sync-accurate', {
    body: { action: 'status' },
  });
  if (error || !data?.status) {
    return {
      ready: false,
      hasClientId: false,
      hasClientSecret: false,
      hasRefreshToken: false,
      hasDirectToken: false,
      hasDbId: false,
      missing: ['ACCURATE_API_TOKEN', 'ACCURATE_SIGNATURE_SECRET'],
    };
  }
  return data.status as AccurateSecretStatus;
}

export async function syncAccurateCategories(): Promise<{ dbName: string; totalCategories: number }> {
  if (!isSupabaseConfigured || !supabase) {
    return { dbName: 'Preview Accurate DB', totalCategories: demoStore.accurateMappings.length };
  }
  const { data, error } = await supabase.functions.invoke('sync-accurate', {
    body: { action: 'sync_categories' },
  });
  if (error) throw new Error(await extractInvokeErrorMessage(error));
  if (data?.error) throw new Error(String(data.error));
  return {
    dbName: String(data.dbName ?? 'Accurate DB'),
    totalCategories: Number(data.totalCategories ?? 0),
  };
}

export async function previewAccurateSync(params: {
  hppSource: 'HIGHEST' | 'INVOICE' | 'AVG_COST';
  cutoffDate: string;
}): Promise<AccurateSyncPreview> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Hubungkan API Accurate di Supabase Secrets terlebih dahulu.');
  }
  const { data, error } = await supabase.functions.invoke('sync-accurate', {
    body: { action: 'preview_sync', ...params },
  });
  if (error) throw new Error(await extractInvokeErrorMessage(error));
  if (data?.error) throw new Error(String(data.error));
  return data as AccurateSyncPreview;
}

export async function applyAccurateSync(params: {
  newProducts: AccurateSyncPreview['newProducts'];
  hppChanges: AccurateSyncPreview['hppChanges'];
  deactivatedIds: string[];
}): Promise<{ insertedProducts: number; queuedApprovals: number; deactivatedCount: number }> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Mode preview tidak dapat menyimpan sync API.');
  }
  const { data, error } = await supabase.functions.invoke('sync-accurate', {
    body: { action: 'apply_sync', ...params },
  });
  if (error) throw new Error(await extractInvokeErrorMessage(error));
  if (data?.error) throw new Error(String(data.error));
  return {
    insertedProducts: Number(data.insertedProducts ?? 0),
    queuedApprovals: Number(data.queuedApprovals ?? 0),
    deactivatedCount: Number(data.deactivatedCount ?? 0),
  };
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

  if (error) throw new Error(await extractInvokeErrorMessage(error));
  if (data?.error) throw new Error(String(data.error));
}

export async function fetchAccurateWebhookLogs(limit = 8): Promise<AccurateWebhookLog[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const { data, error } = await supabase
    .from('accurate_webhook_logs')
    .select('id, trigger_source, event_type, reference_no, queued_count, new_products_count, status, summary, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error || !data) return [];
  return data as AccurateWebhookLog[];
}

export async function fetchProductSupplierPrices(): Promise<ProductSupplierPrice[]> {
  if (!isSupabaseConfigured || !supabase) {
    return [...demoStore.supplierPrices];
  }

  const allRows: ProductSupplierPrice[] = [];
  const pageSize = 1000;
  let from = 0;

  while (true) {
    const { data, error } = await supabase
      .from('product_supplier_prices')
      .select(
        'id, product_id, supplier_key, supplier_name, unit_price, invoice_no, invoice_date, notes, source, updated_at'
      )
      .order('invoice_date', { ascending: false, nullsFirst: false })
      .range(from, from + pageSize - 1);

    if (error) {
      throw new Error(error.message);
    }
    const batch = (data ?? []) as ProductSupplierPrice[];
    allRows.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }

  return allRows;
}

export async function syncAccurateSupplierPrices(
  cutoffDate = '2026-09-01',
  endDate?: string
): Promise<AccurateSupplierSyncResult> {
  if (!isSupabaseConfigured || !supabase) {
    const uniqueProds = new Set(demoStore.supplierPrices.map((r) => r.product_id));
    const uniqueSups = new Set(demoStore.supplierPrices.map((r) => r.supplier_key));
    return {
      dbName: 'Demo Preview DB',
      cutoffDate,
      invoicesScannedCount: 4,
      failedInvoiceDetailsCount: 0,
      upsertedCount: demoStore.supplierPrices.length,
      matchedProductCount: uniqueProds.size,
      supplierCount: uniqueSups.size,
    };
  }

  const { data, error } = await supabase.functions.invoke('sync-accurate', {
    body: {
      action: 'sync_suppliers',
      cutoffDate,
      ...(endDate ? { endDate } : {}),
    },
  });

  if (error) throw new Error(await extractInvokeErrorMessage(error));
  if (data?.error) throw new Error(String(data.error));

  return {
    dbName: String(data?.dbName ?? 'Accurate Online'),
    cutoffDate: String(data?.cutoffDate ?? cutoffDate),
    invoicesScannedCount: Number(data?.invoicesScannedCount ?? 0),
    failedInvoiceDetailsCount: Number(data?.failedInvoiceDetailsCount ?? 0),
    upsertedCount: Number(data?.upsertedCount ?? 0),
    matchedProductCount: Number(data?.matchedProductCount ?? 0),
    supplierCount: Number(data?.supplierCount ?? 0),
  };
}

export async function syncAccurateSupplierPricesChunked(
  cutoffDate = '2026-09-01',
  onProgress?: (label: string) => void
): Promise<AccurateSupplierSyncResult> {
  if (!isSupabaseConfigured || !supabase) {
    return syncAccurateSupplierPrices(cutoffDate);
  }

  const startMs = Date.parse(`${cutoffDate}T00:00:00Z`);
  const todayIso = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
  const endMs = Date.parse(`${todayIso}T00:00:00Z`);
  const windowDays = 21;
  const dayMs = 86_400_000;

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs - startMs <= windowDays * dayMs) {
    return syncAccurateSupplierPrices(cutoffDate);
  }

  // Pull newest windows first so latest invoices land in Supabase immediately
  const windows: Array<{ from: string; to: string }> = [];
  let curEnd = endMs;
  while (curEnd >= startMs) {
    const curStart = Math.max(startMs, curEnd - (windowDays - 1) * dayMs);
    windows.push({
      from: new Date(curStart).toISOString().slice(0, 10),
      to: new Date(curEnd).toISOString().slice(0, 10),
    });
    curEnd = curStart - dayMs;
  }

  let dbName = 'Accurate Online';
  let invoicesScannedCount = 0;
  let failedInvoiceDetailsCount = 0;
  let upsertedCount = 0;
  let matchedProductCount = 0;
  let supplierCount = 0;

  for (let i = 0; i < windows.length; i += 1) {
    const w = windows[i];
    onProgress?.(`Tarik periode ${i + 1}/${windows.length} (${w.from} s/d ${w.to})...`);
    const res = await syncAccurateSupplierPrices(w.from, w.to);
    dbName = res.dbName;
    invoicesScannedCount += res.invoicesScannedCount;
    failedInvoiceDetailsCount += res.failedInvoiceDetailsCount;
    upsertedCount += res.upsertedCount;
    matchedProductCount = Math.max(matchedProductCount, res.matchedProductCount);
    supplierCount = Math.max(supplierCount, res.supplierCount);
  }

  return {
    dbName,
    cutoffDate,
    invoicesScannedCount,
    failedInvoiceDetailsCount,
    upsertedCount,
    matchedProductCount,
    supplierCount,
  };
}

// ============================================================================
// SUB PEMBELIAN: STOK GUDANG, MINIMUM STOK, TRANSFER & ANALISA ACCURATE
// ============================================================================

export async function fetchPurchasingStockWorkspace(
  roleOverride?: UserRole
): Promise<PurchasingStockWorkspace> {
  if (!isSupabaseConfigured || !supabase) {
    const activeRole =
      roleOverride ??
      demoStore.profiles.find((p) => p.id === demoCurrentUserId)?.role ??
      'ADMINISTRATOR';
    const perms = fallbackPermissionsForRole(activeRole);
    const canManage = Boolean(perms.can_manage_stock || activeRole === 'ADMINISTRATOR');
    const canSup = Boolean(perms.can_view_supplier_prices || activeRole === 'ADMINISTRATOR');
    const catMap = new Map(demoStore.categories.map((c) => [c.id, c.name]));

    const items: ProductStockProfile[] = demoStore.products
      .filter((p) => p.is_active)
      .map((p) => {
        const sp = demoStore.stockProfiles[p.id];
        const supList = canSup
          ? demoStore.supplierPrices
              .filter((s) => s.product_id === p.id)
              .sort((a, b) => Number(a.unit_price) - Number(b.unit_price))
          : [];
        const best = supList[0] ?? null;

        return {
          product_id: p.id,
          kode_barang: p.kode_barang,
          nama_produk: p.nama_produk,
          category_id: p.category_id,
          category_name: catMap.get(p.category_id) ?? 'Lainnya',
          satuan: p.satuan || 'Pcs',
          jogja_stock: sp?.jogja_stock ?? 0,
          semarang_stock: sp?.semarang_stock ?? 0,
          transit_stock: sp?.transit_stock ?? 0,
          total_stock: sp?.total_stock ?? 0,
          available_to_sell: sp?.available_to_sell ?? 0,
          jogja_min_stock: sp?.jogja_min_stock ?? 0,
          semarang_min_stock: sp?.semarang_min_stock ?? 0,
          move_type: sp?.move_type ?? 'UNSET',
          locked_manual: sp?.locked_manual ?? false,
          period_months: sp?.period_months ?? demoStore.purchasingSettings.analysis_months,
          period_start_date: sp?.period_start_date ?? null,
          period_end_date: sp?.period_end_date ?? null,
          qty_in_period: sp?.qty_in_period ?? 0,
          qty_out_raw_period: sp?.qty_out_raw_period ?? 0,
          transfer_out_period: sp?.transfer_out_period ?? 0,
          net_out_period: sp?.net_out_period ?? 0,
          avg_monthly_out: sp?.avg_monthly_out ?? 0,
          last_month_out: sp?.last_month_out ?? 0,
          last_month_jogja_out: sp?.last_month_jogja_out ?? 0,
          last_month_semarang_out: sp?.last_month_semarang_out ?? 0,
          last_month_label: sp?.last_month_label ?? 'Des 2026',
          max_avg_or_last_out:
            sp?.max_avg_or_last_out ??
            Math.max(sp?.avg_monthly_out ?? 0, sp?.last_month_out ?? 0),
          jogja_out_monthly: sp?.jogja_out_monthly ?? 0,
          semarang_out_monthly: sp?.semarang_out_monthly ?? 0,
          active_months_count: sp?.active_months_count ?? 0,
          days_since_last_out: sp?.days_since_last_out ?? null,
          recommended_move_type: sp?.recommended_move_type ?? 'UNSET',
          recommended_jogja_min: sp?.recommended_jogja_min ?? 0,
          recommended_semarang_min: sp?.recommended_semarang_min ?? 0,
          stock_synced_at: sp?.stock_synced_at ?? null,
          analytics_synced_at: sp?.analytics_synced_at ?? null,
          best_supplier_name: best?.supplier_name ?? null,
          best_supplier_price: best ? Number(best.unit_price) : null,
          best_supplier_date: best?.invoice_date ?? null,
          best_supplier_invoice: best?.invoice_no ?? null,
          supplier_count: supList.length,
        };
      });

    return {
      can_manage_stock: canManage,
      can_view_supplier_prices: canSup,
      settings: { ...demoStore.purchasingSettings },
      categories: demoStore.categories.map((c) => ({
        id: c.id,
        name: c.name,
        sort_order: c.sort_order,
      })),
      items,
    };
  }

  const { data, error } = await supabase.rpc('get_purchasing_stock_workspace');
  if (error) throw new Error(error.message);
  return data as PurchasingStockWorkspace;
}

export async function syncAccurateWarehouseStocks(): Promise<StockSyncResult> {
  if (!isSupabaseConfigured || !supabase) {
    demoStore.purchasingSettings.last_stock_sync_at = new Date().toISOString();
    return {
      dbName: 'Demo Preview DB',
      upsertedCount: Object.keys(demoStore.stockProfiles).length,
      totalProducts: demoStore.products.filter((p) => p.is_active).length,
    };
  }

  const { data, error } = await supabase.functions.invoke('sync-accurate', {
    body: { action: 'sync_stocks' },
  });
  if (error) throw new Error(await extractInvokeErrorMessage(error));
  if (data?.error) throw new Error(String(data.error));

  return {
    dbName: String(data?.dbName ?? 'Accurate Online'),
    upsertedCount: Number(data?.upsertedCount ?? 0),
    totalProducts: Number(data?.totalProducts ?? 0),
  };
}

export async function syncAccurateStockAnalytics(
  months?: number,
  onProgress?: (label: string) => void
): Promise<StockAnalyticsSyncResult> {
  const validMonths = (m: number | undefined): 3 | 5 | 6 | 12 =>
    m === 3 || m === 5 || m === 6 || m === 12 ? m : 6;

  if (!isSupabaseConfigured || !supabase) {
    const useMonths = validMonths(months ?? demoStore.purchasingSettings.analysis_months);
    demoStore.purchasingSettings.analysis_months = useMonths;
    demoStore.purchasingSettings.last_analytics_sync_at = new Date().toISOString();
    for (const p of demoStore.products) {
      const sp = demoStore.stockProfiles[p.id];
      if (!sp) continue;
      const rec = computeFormulaRecommendation(
        {
          ...sp,
          product_id: p.id,
          kode_barang: p.kode_barang,
          nama_produk: p.nama_produk,
          category_id: p.category_id,
          category_name: '',
          satuan: p.satuan,
          best_supplier_name: null,
          best_supplier_price: null,
          best_supplier_date: null,
          best_supplier_invoice: null,
          supplier_count: 0,
        },
        demoStore.purchasingSettings
      );
      sp.recommended_move_type = rec.moveType;
      sp.recommended_jogja_min = rec.jogjaMin;
      sp.recommended_semarang_min = rec.semarangMin;
      if (demoStore.purchasingSettings.apply_mode === 'AUTO_UNLOCKED' && !sp.locked_manual) {
        sp.move_type = rec.moveType;
        sp.jogja_min_stock = rec.jogjaMin;
        sp.semarang_min_stock = rec.semarangMin;
      }
    }
    return {
      dbName: 'Demo Preview DB',
      months: useMonths,
      totalProducts: demoStore.products.filter((p) => p.is_active).length,
      processedCount: demoStore.products.filter((p) => p.is_active).length,
      upsertedCount: Object.keys(demoStore.stockProfiles).length,
    };
  }

  onProgress?.('Mengambil daftar Pengiriman Pesanan Accurate...');
  const { data: listData, error: listErr } = await supabase.functions.invoke('sync-accurate', {
    body: {
      action: 'list_delivery_orders',
      ...(months ? { months } : {}),
    },
  });
  if (listErr) throw new Error(await extractInvokeErrorMessage(listErr));
  if (listData?.error) throw new Error(String(listData.error));

  const dbName = String(listData?.dbName ?? 'Accurate Online');
  const apiHost = typeof listData?.apiHost === 'string' ? listData.apiHost : undefined;
  const unitRatios =
    listData?.unitRatios && typeof listData.unitRatios === 'object'
      ? (listData.unitRatios as Record<string, Record<string, number>>)
      : undefined;
  const resolvedMonths = validMonths(Number(listData?.months ?? months));
  const startIso = String(listData?.startIso ?? '');
  const endIso = String(listData?.endIso ?? '');
  const monthBuckets = (listData?.monthBuckets ?? []) as Array<{
    key: string;
    label: string;
  }>;
  const deliveryOrders = (listData?.deliveryOrders ?? []) as Array<{
    id: number;
    monthKey: string;
  }>;

  // Map[kodeKey][monthKey] = { total, jogja, semarang }
  const salesByKode: Record<
    string,
    Record<string, { total: number; jogja: number; semarang: number }>
  > = {};

  const batchSize = 55;
  for (let i = 0; i < deliveryOrders.length; i += batchSize) {
    const chunk = deliveryOrders.slice(i, i + batchSize);
    const done = Math.min(i + chunk.length, deliveryOrders.length);
    onProgress?.(`Membaca Pengiriman Pesanan Accurate (${formatNumber(done)}/${formatNumber(deliveryOrders.length)} SJ)...`);

    const { data: scanData, error: scanErr } = await supabase.functions.invoke('sync-accurate', {
      body: {
        action: 'scan_delivery_batch',
        orders: chunk,
        ...(apiHost ? { apiHost } : {}),
        ...(unitRatios ? { unitRatios } : {}),
      },
    });
    if (scanErr) throw new Error(await extractInvokeErrorMessage(scanErr));
    if (scanData?.error) throw new Error(String(scanData.error));

    const chunkSales = (scanData?.salesByKode ?? {}) as Record<
      string,
      Record<string, { total: number; jogja: number; semarang: number }>
    >;
    for (const [kode, mObj] of Object.entries(chunkSales)) {
      if (!salesByKode[kode]) salesByKode[kode] = {};
      for (const [mKey, vals] of Object.entries(mObj)) {
        const prev = salesByKode[kode][mKey] ?? { total: 0, jogja: 0, semarang: 0 };
        prev.total += Number(vals.total ?? 0);
        prev.jogja += Number(vals.jogja ?? 0);
        prev.semarang += Number(vals.semarang ?? 0);
        salesByKode[kode][mKey] = prev;
      }
    }
  }

  onProgress?.('Menyimpan rekap pergerakan 7 kategori...');
  const { data: saveData, error: saveErr } = await supabase.functions.invoke('sync-accurate', {
    body: {
      action: 'save_delivery_analytics',
      months: resolvedMonths,
      startIso,
      endIso,
      monthBuckets,
      salesByKode,
      ...(apiHost ? { apiHost } : {}),
    },
  });
  if (saveErr) throw new Error(await extractInvokeErrorMessage(saveErr));
  if (saveData?.error) throw new Error(String(saveData.error));

  return {
    dbName: String(saveData?.dbName ?? dbName),
    months: resolvedMonths,
    totalProducts: Number(saveData?.totalProducts ?? 0),
    processedCount: deliveryOrders.length,
    upsertedCount: Number(saveData?.upsertedCount ?? 0),
  };
}

export async function saveProductStockSetting(params: {
  product_id: string;
  move_type: StockMoveType;
  jogja_min_stock: number;
  semarang_min_stock: number;
  locked_manual: boolean;
}): Promise<void> {
  if (!isSupabaseConfigured || !supabase) {
    const existing = demoStore.stockProfiles[params.product_id];
    demoStore.stockProfiles[params.product_id] = {
      ...(existing ?? {
        jogja_stock: 0,
        semarang_stock: 0,
        transit_stock: 0,
        total_stock: 0,
        available_to_sell: 0,
        period_months: 6,
        period_start_date: null,
        period_end_date: null,
        qty_in_period: 0,
        qty_out_raw_period: 0,
        transfer_out_period: 0,
        net_out_period: 0,
        avg_monthly_out: 0,
        last_month_out: 0,
        last_month_jogja_out: 0,
        last_month_semarang_out: 0,
        last_month_label: 'Des 2026',
        max_avg_or_last_out: 0,
        jogja_out_monthly: 0,
        semarang_out_monthly: 0,
        active_months_count: 0,
        days_since_last_out: null,
        recommended_move_type: 'UNSET',
        recommended_jogja_min: 0,
        recommended_semarang_min: 0,
        stock_synced_at: null,
        analytics_synced_at: null,
      }),
      move_type: params.move_type,
      jogja_min_stock: Math.max(0, params.jogja_min_stock),
      semarang_min_stock: Math.max(0, params.semarang_min_stock),
      locked_manual: params.locked_manual,
    };
    return;
  }

  const { error } = await supabase.rpc('save_product_stock_setting', {
    p_product_id: params.product_id,
    p_move_type: params.move_type,
    p_jogja_min_stock: Math.max(0, params.jogja_min_stock),
    p_semarang_min_stock: Math.max(0, params.semarang_min_stock),
    p_locked_manual: params.locked_manual,
  });
  if (error) throw new Error(error.message);
}

export async function savePurchasingSettings(params: {
  analysis_months: 3 | 5 | 6 | 12;
  super_fast_monthly_min: number;
  fast_monthly_min: number;
  medium_monthly_min: number;
  slow_rutin_min_months: number;
  dead_stock_days: number;
  target_buffer_days: number;
  buffer_mode?: BufferMode;
  min_stock_basis: MinStockBasis;
  apply_mode: StockApplyMode;
}): Promise<void> {
  const cleanBufferMode: BufferMode = params.buffer_mode ?? 'TIERED';
  if (!isSupabaseConfigured || !supabase) {
    demoStore.purchasingSettings = {
      ...demoStore.purchasingSettings,
      ...params,
      buffer_mode: cleanBufferMode,
    };
    return;
  }

  const { error } = await supabase.rpc('save_purchasing_settings', {
    p_analysis_months: params.analysis_months,
    p_super_fast_monthly_min: params.super_fast_monthly_min,
    p_fast_monthly_min: params.fast_monthly_min,
    p_medium_monthly_min: params.medium_monthly_min,
    p_slow_rutin_min_months: params.slow_rutin_min_months,
    p_dead_stock_days: params.dead_stock_days,
    p_target_buffer_days: params.target_buffer_days,
    p_buffer_mode: cleanBufferMode,
    p_min_stock_basis: params.min_stock_basis,
    p_apply_mode: params.apply_mode,
  });
  if (error) throw new Error(error.message);
}

export async function applyRecommendedStockMovements(
  productIds?: string[] | null
): Promise<number> {
  if (!isSupabaseConfigured || !supabase) {
    let count = 0;
    for (const p of demoStore.products) {
      const sp = demoStore.stockProfiles[p.id];
      if (!sp) continue;
      if (productIds && !productIds.includes(p.id)) continue;
      if (!productIds && sp.locked_manual) continue;
      const rec = computeFormulaRecommendation(
        {
          ...sp,
          product_id: p.id,
          kode_barang: p.kode_barang,
          nama_produk: p.nama_produk,
          category_id: p.category_id,
          category_name: '',
          satuan: p.satuan,
          best_supplier_name: null,
          best_supplier_price: null,
          best_supplier_date: null,
          best_supplier_invoice: null,
          supplier_count: 0,
        },
        demoStore.purchasingSettings
      );
      sp.move_type = rec.moveType;
      sp.jogja_min_stock = rec.jogjaMin;
      sp.semarang_min_stock = rec.semarangMin;
      sp.recommended_move_type = rec.moveType;
      sp.recommended_jogja_min = rec.jogjaMin;
      sp.recommended_semarang_min = rec.semarangMin;
      sp.locked_manual = false;
      count += 1;
    }
    return count;
  }

  const { data, error } = await supabase.rpc('apply_recommended_stock_movements', {
    p_product_ids: productIds ?? null,
  });
  if (error) throw new Error(error.message);
  if (typeof data === 'number') return data;
  return Number((data as { updated_count?: number } | null)?.updated_count ?? 0);
}
