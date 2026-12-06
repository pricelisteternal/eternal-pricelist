export type UserRole = 'ADMINISTRATOR' | 'CRM' | 'SALES';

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
  ongkir_override_rp: number | null;
  ongkir_efektif_rp: number | null;
  hpp_efektif: number | null;
  tiers: ProductTierPrice[];
}

export interface ChannelMarkups {
  CRM: number;
  SALES: number;
}

export interface PricelistPayload {
  role: UserRole;
  markups: ChannelMarkups | null;
  tiers: QtyTier[];
  categories: Category[];
  products: PricelistProduct[];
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
