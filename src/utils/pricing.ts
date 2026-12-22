import type {
  ChannelMarkups,
  HppChangeRequest,
  ParsedPurchaseCandidate,
  PricelistProduct,
  ProductTierPrice,
  UserRole,
} from '../types/pricing';

/**
 * Pembulatan bulat terdekat (ROUND(..., 0)).
 */
export function roundRupiah(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value);
}

/**
 * Pembulatan ke atas ke Rp 1 bulat tanpa koma (contoh: 421,75 -> 422; 349,21 -> 350).
 * Menghilangkan noise floating-point terlebih dahulu agar bilangan bulat persis tidak melompat.
 */
export function ceilRupiah(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const clean = Math.round(value * 1e4) / 1e4;
  return Math.ceil(clean);
}

/**
 * Pembulatan harga jual ke atas ke kelipatan Rp 5 (contoh: 661,2 -> 665; 668,4 -> 670).
 */
export function ceilToMultiple5(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const clean = Math.round(value * 1e4) / 1e4;
  return Math.ceil(clean / 5) * 5;
}

/**
 * Format angka Rupiah tanpa koma desimal (contoh: Rp 551).
 */
export function formatRupiah(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `Rp ${Math.round(value).toLocaleString('id-ID')}`;
}

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return Math.round(value).toLocaleString('id-ID');
}

/**
 * Format HPP per Pcs dengan hingga 2 desimal bila ada pecahan (contoh: Rp 349,21).
 */
export function formatUnitCost(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const rounded2 = Math.round(value * 100) / 100;
  return `Rp ${rounded2.toLocaleString('id-ID', {
    minimumFractionDigits: Number.isInteger(rounded2) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Menghitung harga per tier dari komponen HPP Beli + Ongkir + Margin Rp + % Channel.
 * Jika hppBeli <= 0 atau marginRp === null (belum diatur), harga dikembalikan null
 * agar tidak ada harga jual salah yang bocor ke tim penjualan.
 */
export function calculateTierPrices(params: {
  hppBeli: number;
  penyesuaianPasarRp?: number;
  ongkirEfektif: number;
  marginRp: number | null;
  markups: ChannelMarkups;
}): {
  hppEfektif: number;
  hargaDasar: number | null;
  hargaCrm: number | null;
  hargaSales: number | null;
} {
  const baseCost = params.hppBeli + (params.penyesuaianPasarRp ?? 0);
  const hppEfektif = Math.max(0, baseCost + params.ongkirEfektif);
  if (baseCost <= 0 || params.marginRp === null) {
    return {
      hppEfektif,
      hargaDasar: null,
      hargaCrm: null,
      hargaSales: null,
    };
  }
  const dasarRaw = hppEfektif + params.marginRp;
  return {
    hppEfektif,
    hargaDasar: ceilToMultiple5(dasarRaw),
    hargaCrm: ceilToMultiple5(dasarRaw * (1 + params.markups.CRM / 100)),
    hargaSales: ceilToMultiple5(dasarRaw * (1 + params.markups.SALES / 100)),
  };
}

/**
 * Menentukan harga satuan yang berlaku untuk jumlah order tertentu berdasarkan 9 tier qty.
 * Jika qty di bawah tier terendah (misal < 50), gunakan tier terendah yang tersedia.
 */
export function pickTierForQty(
  tiers: ProductTierPrice[],
  qty: number,
  role: UserRole
): { tier: ProductTierPrice; unitPrice: number } | null {
  const available = tiers
    .filter((t) => {
      const p = role === 'CRM' ? t.harga_crm : t.harga_sales;
      return p !== null && p > 0;
    })
    .sort((a, b) => a.min_qty - b.min_qty);

  if (available.length === 0) return null;

  let chosen = available[0];
  for (const t of available) {
    if (qty >= t.min_qty) {
      chosen = t;
    }
  }
  const unitPrice = (role === 'CRM' ? chosen.harga_crm : chosen.harga_sales) ?? 0;
  return { tier: chosen, unitPrice };
}

export const JASA_SCREEN_MAX_EXCLUSIVE_QTY = 1000;

export interface OrderSimulationResult {
  qty: number;
  unitPrice: number;
  subtotal: number;
  jasaScreenFee: number;
  total: number;
}

/**
 * Menghitung simulasi total order cetak/sablon dengan tambahan flat Jasa Screen
 * khusus pemesanan di bawah 1.000 Pcs.
 */
export function calculateOrderSimulation(params: {
  unitPrice: number;
  qty: number;
  jasaScreenRp?: number | null;
}): OrderSimulationResult {
  const qty = Number.isFinite(params.qty) ? Math.max(0, Math.floor(params.qty)) : 0;
  const unitPrice = Number.isFinite(params.unitPrice) ? Math.max(0, params.unitPrice) : 0;
  const subtotal = unitPrice * qty;
  const rawScreen = Number(params.jasaScreenRp ?? 0);
  const jasaScreenFee =
    qty > 0 && qty < JASA_SCREEN_MAX_EXCLUSIVE_QTY && Number.isFinite(rawScreen) && rawScreen > 0
      ? rawScreen
      : 0;
  return {
    qty,
    unitPrice,
    subtotal,
    jasaScreenFee,
    total: subtotal + jasaScreenFee,
  };
}

export type WhatsAppQuoteMode = 'CETAK' | 'POLOS' | 'ALL';

export interface FormatWhatsAppQuoteOptions {
  jasaScreenRp?: number | null;
  mode?: WhatsAppQuoteMode;
}

/**
 * Menghasilkan teks daftar harga rapi untuk langsung disalin ke WhatsApp.
 * - `mode: 'POLOS'`: hanya menyalin harga Barang Polos (tanpa Jasa Screen).
 * - `mode: 'CETAK'`: hanya menyalin harga Cetak/Sablon + Jasa Screen bila qty < 1.000 Pcs.
 * - `mode: 'ALL'` (default): menyertakan keduanya bila tidak dipisah.
 */
export function formatWhatsAppQuote(
  product: PricelistProduct,
  channel: 'CRM' | 'SALES',
  simQty?: number,
  options?: FormatWhatsAppQuoteOptions
): string {
  const mode: WhatsAppQuoteMode = options?.mode ?? 'ALL';
  const rawScreen = Number(options?.jasaScreenRp ?? 0);
  const jasaScreenRp = Number.isFinite(rawScreen) && rawScreen > 0 ? rawScreen : 0;

  const validTiers = product.tiers.filter((t) => {
    const val = channel === 'CRM' ? t.harga_crm : t.harga_sales;
    return val !== null && val > 0;
  });
  const polosPrice =
    channel === 'CRM' ? (product.polos_harga_crm ?? null) : (product.polos_harga_sales ?? null);
  const hasPolos = polosPrice !== null && polosPrice > 0;
  const cleanQty = typeof simQty === 'number' && Number.isFinite(simQty) ? Math.floor(simQty) : 0;

  const headerSuffix = mode === 'POLOS' ? `${product.category_name} — Polos` : product.category_name;
  const lines: string[] = [
    `*${product.nama_produk}* (${headerSuffix})`,
    `Kode: ${product.kode_barang}`,
    '',
  ];

  if (mode === 'POLOS') {
    if (!hasPolos) {
      lines.push('Harga Barang Polos belum tersedia — hubungi Administrator.');
      return lines.join('\n');
    }
    if (cleanQty > 0) {
      lines.push(`• Qty Order: ${formatNumber(cleanQty)} ${product.satuan}`);
      lines.push(`• Harga Barang Polos: ${formatRupiah(polosPrice)} / ${product.satuan}`);
      lines.push(`• Estimasi Total: ${formatRupiah(polosPrice * cleanQty)}`);
    } else {
      lines.push(`• Harga Barang Polos: ${formatRupiah(polosPrice)} / ${product.satuan}`);
    }
    return lines.join('\n');
  }

  if (validTiers.length === 0 && (mode === 'CETAK' || !hasPolos)) {
    lines.push('Harga belum tersedia — hubungi Administrator.');
    return lines.join('\n');
  }

  if (cleanQty > 0) {
    const picked = pickTierForQty(product.tiers, cleanQty, channel);
    if (picked) {
      const sim = calculateOrderSimulation({
        unitPrice: picked.unitPrice,
        qty: cleanQty,
        jasaScreenRp,
      });
      lines.push(`• Qty Order: ${formatNumber(cleanQty)} ${product.satuan}`);
      lines.push(`• Harga Satuan: ${formatRupiah(picked.unitPrice)}`);
      if (sim.jasaScreenFee > 0) {
        lines.push(`• Subtotal Produk: ${formatRupiah(sim.subtotal)}`);
        lines.push(
          `• Jasa Screen (< 1.000 Pcs): ${formatRupiah(sim.jasaScreenFee)}`
        );
      }
      lines.push(`• Estimasi Total: ${formatRupiah(sim.total)}`);
      if (mode === 'ALL' && hasPolos) {
        lines.push(
          `• Barang Polos: ${formatRupiah(polosPrice)} / ${product.satuan} (Total ${formatRupiah(polosPrice * cleanQty)})`
        );
      }
      return lines.join('\n');
    }
    if (mode === 'ALL' && hasPolos) {
      lines.push(`• Qty Order: ${formatNumber(cleanQty)} ${product.satuan}`);
      lines.push(
        `• Barang Polos: ${formatRupiah(polosPrice)} / ${product.satuan} (Total ${formatRupiah(polosPrice * cleanQty)})`
      );
      return lines.join('\n');
    }
  }

  if (mode === 'ALL' && hasPolos) {
    lines.push(`• Barang Polos: ${formatRupiah(polosPrice)} / ${product.satuan}`);
  }

  for (const t of validTiers) {
    const val = channel === 'CRM' ? t.harga_crm : t.harga_sales;
    lines.push(`• Min. ${t.label}: ${formatRupiah(val)} / ${product.satuan}`);
  }

  if (jasaScreenRp > 0 && validTiers.length > 0) {
    lines.push('');
    lines.push(
      `_Catatan: Order di bawah 1.000 Pcs dikenakan tambahan Jasa Screen ${formatRupiah(jasaScreenRp)}._`
    );
  }

  return lines.join('\n');
}

function normalizeHeader(h: unknown): string {
  return String(h ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function parseNumericCell(val: unknown): number | null {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const raw = String(val ?? '').trim();
  if (!raw) return null;
  // Support 1.250,50 or 1,250.50 or 450
  const cleaned = raw.replace(/[^0-9.,-]/g, '');
  if (!cleaned) return null;
  // If both comma and dot, or Indonesian format 1.000
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    return Number(cleaned.replace(/\./g, '').replace(',', '.'));
  }
  return Number(cleaned.replace(/,/g, ''));
}

/**
 * Mem-parsing data baris Excel/CSV (misal export Faktur Pembelian Accurate Online
 * atau daftar HPP Purchasing) dan mencocokkannya dengan produk di database.
 */
export function parseAccuratePurchaseRows(
  rows: Record<string, unknown>[],
  products: PricelistProduct[],
  options: { allowZeroHpp?: boolean } = {}
): ParsedPurchaseCandidate[] {
  const byCode = new Map<string, PricelistProduct>();
  const byName = new Map<string, PricelistProduct>();

  for (const p of products) {
    byCode.set(p.kode_barang.trim().toUpperCase(), p);
    byName.set(p.nama_produk.trim().toUpperCase(), p);
  }

  const results: ParsedPurchaseCandidate[] = [];

  rows.forEach((row, idx) => {
    const mapped = new Map<string, unknown>();
    for (const [k, v] of Object.entries(row)) {
      mapped.set(normalizeHeader(k), v);
    }

    const pick = (...candidates: string[]): unknown => {
      for (const c of candidates) {
        if (mapped.has(c) && mapped.get(c) !== undefined && String(mapped.get(c)).trim() !== '') {
          return mapped.get(c);
        }
      }
      return undefined;
    };

    const kodeRaw = pick('KODEBARANG', 'ITEMNO', 'KODEITEM', 'KODE', 'SKU', 'NOITEM');
    const namaRaw = pick('NAMAPRODUK', 'NAMABARANG', 'ITEMNAME', 'DESKRIPSI', 'PRODUK', 'BARANG');
    const kategoriRaw = pick('KATEGORI', 'CATEGORY', 'KATEGORIBARANG', 'ITEMCATEGORY', 'GRUP');
    const satuanRaw = pick('SATUAN', 'UNIT', 'UOM', 'UNITNAME');
    const hargaRaw = pick(
      'HARGABELI',
      'HARGABELITERAKHIR',
      'ATURHPP',
      'HPPBELI',
      'HARGASATUAN',
      'UNITPRICE',
      'HARGA',
      'HPP'
    );
    const invoiceNoRaw = pick('NOFAKTUR', 'NOMORFAKTUR', 'INVOICENO', 'BILLNO', 'NOINVOICE');
    const invoiceDateRaw = pick('TGLFAKTUR', 'TANGGALFAKTUR', 'INVOICEDATE', 'TANGGAL', 'DATE');
    const supplierRaw = pick('SUPPLIER', 'NAMASUPPLIER', 'VENDOR', 'PEMASOK');

    const parsedHpp = parseNumericCell(hargaRaw);
    const hppBaru = parsedHpp === null ? 0 : ceilRupiah(parsedHpp);
    if (!options.allowZeroHpp && (parsedHpp === null || hppBaru <= 0)) return;
    if (hppBaru < 0) return;

    const kodeStr = String(kodeRaw ?? '').trim();
    const namaStr = String(namaRaw ?? '').trim();
    if (!kodeStr && !namaStr) return;

    const matchedProduct =
      (kodeStr ? byCode.get(kodeStr.toUpperCase()) : undefined) ??
      (namaStr ? byName.get(namaStr.toUpperCase()) : undefined);

    results.push({
      rowIndex: idx + 2,
      kode_barang: kodeStr || matchedProduct?.kode_barang || '',
      nama_produk: namaStr || matchedProduct?.nama_produk || '',
      category_name: kategoriRaw ? String(kategoriRaw).trim() : matchedProduct?.category_name ?? null,
      satuan: satuanRaw ? String(satuanRaw).trim() : matchedProduct?.satuan ?? 'Pcs',
      hpp_baru: Math.round(hppBaru * 100) / 100,
      invoice_no: invoiceNoRaw ? String(invoiceNoRaw).trim() : null,
      invoice_date: invoiceDateRaw ? String(invoiceDateRaw).trim().slice(0, 10) : null,
      supplier_name: supplierRaw ? String(supplierRaw).trim() : null,
      matchedProduct,
    });
  });

  return results;
}

export type HppDeltaCategory = 'NEW' | 'UP' | 'DOWN' | 'SAME';

/**
 * Mengklasifikasikan arah perubahan HPP antara harga lama dan baru.
 */
export function classifyHppChange(hppLama: number, hppBaru: number): HppDeltaCategory {
  if (hppLama <= 0 && hppBaru > 0) return 'NEW';
  if (hppBaru > hppLama) return 'UP';
  if (hppBaru < hppLama) return 'DOWN';
  return 'SAME';
}

export interface HppRecapSummary {
  totalRows: number;
  uniqueProducts: number;
  naikCount: number;
  turunCount: number;
  baruCount: number;
  tetapCount: number;
  maxNaikRp: number;
  maxTurunRp: number;
}

/**
 * Menghitung ringkasan rekapan selisih HPP untuk laporan cek & export Excel.
 */
export function summarizeHppRequests(
  rows: ReadonlyArray<Pick<HppChangeRequest, 'product_id' | 'hpp_lama' | 'hpp_baru'>>
): HppRecapSummary {
  const uniqueIds = new Set<string>();
  let naikCount = 0;
  let turunCount = 0;
  let baruCount = 0;
  let tetapCount = 0;
  let maxNaikRp = 0;
  let maxTurunRp = 0;

  for (const r of rows) {
    uniqueIds.add(r.product_id);
    const kind = classifyHppChange(r.hpp_lama, r.hpp_baru);
    const diff = r.hpp_baru - r.hpp_lama;
    if (kind === 'NEW') {
      baruCount += 1;
    } else if (kind === 'UP') {
      naikCount += 1;
      if (diff > maxNaikRp) maxNaikRp = diff;
    } else if (kind === 'DOWN') {
      turunCount += 1;
      if (Math.abs(diff) > maxTurunRp) maxTurunRp = Math.abs(diff);
    } else {
      tetapCount += 1;
    }
  }

  return {
    totalRows: rows.length,
    uniqueProducts: uniqueIds.size,
    naikCount,
    turunCount,
    baruCount,
    tetapCount,
    maxNaikRp,
    maxTurunRp,
  };
}

/**
 * Memetakan kode sumber HPP database ke label yang ramah dibaca pengguna.
 */
export function formatHppSourceLabel(source?: string | null): string | null {
  if (!source) return null;
  switch (source) {
    case 'MANUAL':
      return 'Input Manual';
    case 'ACCURATE_API':
      return 'Pembelian Accurate';
    case 'ACCURATE_AVG':
      return 'Nilai Satuan Accurate';
    case 'EXCEL_IMPORT':
    case 'ACCURATE_EXCEL':
      return 'Import Excel';
    case 'ACCURATE':
      return 'Accurate';
    default:
      return source;
  }
}
