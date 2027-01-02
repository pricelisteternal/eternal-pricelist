export type UserRole = string;

export interface RolePermissions {
  code: string;
  label: string;
  can_view_hpp: boolean;
  can_edit_hpp: boolean;
  can_view_crm_price: boolean;
  can_view_sales_price: boolean;
  can_manage_margins: boolean;
  can_manage_team: boolean;
  can_view_stock?: boolean;
  can_manage_stock?: boolean;
  can_view_supplier_prices?: boolean;
}

export interface AppRole extends RolePermissions {
  description: string | null;
  is_system: boolean;
}

export interface Branch {
  id: string;
  name: string;
  is_active: boolean;
}

export interface Profile {
  id: string;
  nama: string;
  username: string;
  email: string | null;
  role: UserRole;
  branch_id: string | null;
  branch_name?: string | null;
  is_active: boolean;
  permissions?: RolePermissions;
}

export interface QtyTier {
  id: string;
  min_qty: number;
  label: string;
  sort_order: number;
}

export interface Category {
  id: string;
  name: string;
  sort_order: number;
  default_ongkir_rp: number | null;
  polos_margin_rp?: number | null;
}

export interface ProductTierPrice {
  tier_id: string;
  min_qty: number;
  label: string;
  margin_rp: number | null;
  harga_dasar: number | null;
  harga_crm: number | null;
  harga_sales: number | null;
}

export interface PricelistProduct {
  id: string;
  kode_barang: string;
  nama_produk: string;
  category_id: string;
  category_name: string;
  satuan: string;
  is_active: boolean;
  hpp_beli: number | null;
  nilai_satuan_accurate?: number | null;
  penyesuaian_pasar_rp?: number | null;
  konversi_satuan?: number | null;
  accurate_item_id?: number | null;
  accurate_category_name?: string | null;
  hpp_source?: string | null;
  last_hpp_sync_at?: string | null;
  ongkir_override_rp: number | null;
  ongkir_efektif_rp: number | null;
  hpp_efektif: number | null;
  polos_margin_rp?: number | null;
  polos_harga_dasar?: number | null;
  polos_harga_crm?: number | null;
  polos_harga_sales?: number | null;
  tiers: ProductTierPrice[];
}

export interface ChannelMarkups {
  CRM: number;
  SALES: number;
}

export interface PricelistPayload {
  role: UserRole;
  permissions?: RolePermissions;
  markups: ChannelMarkups | null;
  jasa_screen_rp?: number;
  tiers: QtyTier[];
  categories: Category[];
  products: PricelistProduct[];
}

export interface AccurateCategoryMapping {
  accurate_category_name: string;
  accurate_category_id: number | null;
  target_category_id: string | null;
  action: 'MAP' | 'SKIP';
  item_count?: number;
}

export interface AccurateSecretStatus {
  ready: boolean;
  hasClientId: boolean;
  hasClientSecret: boolean;
  hasRefreshToken: boolean;
  hasDirectToken: boolean;
  hasDbId: boolean;
  missing: string[];
}

export interface AccurateSyncPreview {
  dbName: string;
  hppSource: 'HIGHEST' | 'INVOICE' | 'AVG_COST';
  cutoffDate: string;
  totalFetchedActive: number;
  skippedByCategory: number;
  unchangedCount: number;
  invoicesScannedCount?: number;
  failedInvoiceDetailsCount?: number;
  newProducts: Array<{
    accurate_item_id: number;
    accurate_category_name: string;
    kode_barang: string;
    nama_produk: string;
    category_id: string;
    satuan: string;
    hpp_beli: number;
    hpp_source: string;
  }>;
  hppChanges: Array<{
    product_id: string | null;
    kode_barang: string;
    nama_produk: string;
    hpp_lama: number;
    hpp_baru: number;
    invoice_no: string | null;
    invoice_date: string | null;
    supplier_name: string | null;
    notes?: string | null;
  }>;
  deactivatedItems: Array<{
    id: string;
    kode_barang: string;
    nama_produk: string;
  }>;
}

export interface CategoryTierMarginRow {
  category_id: string;
  tier_id: string;
  margin_rp: number | null;
}

export type HppChangeSource = 'MANUAL' | 'EXCEL_IMPORT' | 'ACCURATE_API';
export type HppRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface HppChangeRequest {
  id: string;
  product_id: string;
  kode_barang?: string;
  nama_produk?: string;
  category_name?: string;
  source: HppChangeSource;
  invoice_no: string | null;
  invoice_date: string | null;
  supplier_name: string | null;
  hpp_lama: number;
  hpp_baru: number;
  nilai_satuan_accurate?: number | null;
  status: HppRequestStatus;
  notes: string | null;
  created_at: string;
  reviewed_at: string | null;
}

export interface ParsedPurchaseCandidate {
  rowIndex: number;
  kode_barang: string;
  nama_produk: string;
  category_name: string | null;
  satuan: string;
  hpp_baru: number;
  invoice_no: string | null;
  invoice_date: string | null;
  supplier_name: string | null;
  matchedProduct?: PricelistProduct;
}

export interface AccurateWebhookLog {
  id: string;
  trigger_source: 'WEBHOOK' | 'CRON' | 'PING';
  event_type: string;
  reference_no: string | null;
  queued_count: number;
  new_products_count: number;
  status: 'SUCCESS' | 'IGNORED' | 'ERROR';
  summary: string | null;
  created_at: string;
}

export interface ProductSupplierPrice {
  id: string;
  product_id: string;
  supplier_key: string;
  supplier_name: string;
  unit_price: number;
  invoice_no: string | null;
  invoice_date: string | null;
  notes: string | null;
  source: string;
  updated_at: string;
}

export interface AccurateSupplierSyncResult {
  dbName: string;
  cutoffDate: string;
  invoicesScannedCount: number;
  failedInvoiceDetailsCount: number;
  upsertedCount: number;
  matchedProductCount: number;
  supplierCount: number;
}

export type StockMoveType =
  | 'SUPER_FAST'
  | 'FAST'
  | 'MEDIUM'
  | 'SLOW_MONTHLY'
  | 'SLOW_SEASONAL'
  | 'SLOW_RARE'
  | 'DEAD_STOCK'
  | 'UNSET';
export type StockApplyMode = 'OPTIONAL' | 'AUTO_UNLOCKED';
export type MinStockBasis = 'MAX_AVG_LAST' | 'AVG_ONLY' | 'BLENDED';
export type BufferMode = 'TIERED' | 'UNIFORM';

export interface PurchasingSettings {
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
  last_stock_sync_at: string | null;
  last_analytics_sync_at: string | null;
}

export interface ProductStockProfile {
  product_id: string;
  kode_barang: string;
  nama_produk: string;
  category_id: string;
  category_name: string;
  satuan: string;
  jogja_stock: number;
  semarang_stock: number;
  transit_stock: number;
  total_stock: number;
  available_to_sell: number;
  jogja_min_stock: number;
  semarang_min_stock: number;
  move_type: StockMoveType;
  locked_manual: boolean;
  period_months: number;
  period_start_date: string | null;
  period_end_date: string | null;
  qty_in_period: number;
  qty_out_raw_period: number;
  transfer_out_period: number;
  net_out_period: number;
  avg_monthly_out: number;
  last_month_out: number;
  last_month_jogja_out: number;
  last_month_semarang_out: number;
  last_month_label: string | null;
  max_avg_or_last_out: number;
  jogja_out_monthly: number;
  semarang_out_monthly: number;
  active_months_count: number;
  days_since_last_out: number | null;
  recommended_move_type: StockMoveType;
  recommended_jogja_min: number;
  recommended_semarang_min: number;
  stock_synced_at: string | null;
  analytics_synced_at: string | null;
  best_supplier_name: string | null;
  best_supplier_price: number | null;
  best_supplier_date: string | null;
  best_supplier_invoice: string | null;
  supplier_count: number;
}

export interface PurchasingStockWorkspace {
  can_manage_stock: boolean;
  can_view_supplier_prices: boolean;
  settings: PurchasingSettings;
  categories: Array<{ id: string; name: string; sort_order: number }>;
  items: ProductStockProfile[];
}

export interface StockSyncResult {
  dbName: string;
  upsertedCount: number;
  totalProducts: number;
}

export interface StockAnalyticsSyncResult {
  dbName: string;
  months: number;
  totalProducts: number;
  processedCount: number;
  upsertedCount: number;
}
