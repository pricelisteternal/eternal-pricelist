import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowDownUp,
  Building2,
  Download,
  LayoutGrid,
  RefreshCw,
  Search,
  Table2,
  TrendingDown,
  X,
} from 'lucide-react';
import type {
  PricelistPayload,
  PricelistProduct,
  ProductSupplierPrice,
  PurchasingStockWorkspace,
} from '../types/pricing';
import { syncAccurateSupplierPricesChunked } from '../services/pricelistService';
import { formatNumber } from '../utils/pricing';

interface AdminSupplierPricesProps {
  payload?: PricelistPayload | null;
  stockWorkspace?: PurchasingStockWorkspace | null;
  supplierPrices: ProductSupplierPrice[];
  loading?: boolean;
  onSynced: (message: string) => Promise<void> | void;
}

type MatrixScope = 'HAS_SUPPLIER' | 'MULTI_SUPPLIER' | 'ALL_ACTIVE';
type ViewMode = 'COMPARISON' | 'MATRIX';
type SortMode = 'SPREAD_DESC' | 'NAME_ASC' | 'SUPPLIER_COUNT_DESC' | 'LATEST_DATE_DESC';

interface ProductComparisonSummary {
  product: PricelistProduct;
  entries: ProductSupplierPrice[]; // Sorted cheapest first, then newest date
  bySupplierKey: Map<string, ProductSupplierPrice>;
  cheapest: ProductSupplierPrice | null;
  mostExpensive: ProductSupplierPrice | null;
  spreadRp: number;
  spreadPct: number;
  latestDate: string;
}

function formatShortDate(isoDate: string | null): string {
  if (!isoDate) return '-';
  const clean = isoDate.slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  return `${parts[2]}/${parts[1]}/${parts[0].slice(2)}`;
}

function formatPct(pct: number): string {
  if (!Number.isFinite(pct) || pct <= 0) return '0%';
  return `${pct.toFixed(1).replace('.', ',')}%`;
}

function parseIndoDecimal(raw: string): number {
  const cleaned = raw.trim().replace(/\./g, '').replace(',', '.');
  const val = Number(cleaned);
  return Number.isFinite(val) ? val : 0;
}

function formatFlexibleRp(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '0';
  const rounded2 = Math.round(val * 100) / 100;
  if (Math.abs(rounded2 - Math.round(rounded2)) < 0.005) {
    return formatNumber(Math.round(rounded2));
  }
  const [intPart, decPart] = rounded2.toFixed(2).split('.');
  return `${formatNumber(Number(intPart))},${decPart}`;
}

interface ParsedSupplierNote {
  qtyLabel: string | null;
  hasExpenseAlloc: boolean;
  expenseLabel: string | null;
  expenseVal: number;
  baseNotaLabel: string | null;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesSupplierSearch(
  item: ProductComparisonSummary,
  rawQuery: string
): { matched: boolean; exactScore: number } {
  const cleanQ = rawQuery.trim().replace(/\s+/g, ' ').toUpperCase();
  if (!cleanQ) return { matched: true, exactScore: 0 };

  const isInvoiceLookup = cleanQ.startsWith('#') || cleanQ.startsWith('PI.');
  const kodeUpper = item.product.kode_barang.trim().toUpperCase();
  const nameUpper = item.product.nama_produk.trim().replace(/\s+/g, ' ').toUpperCase();
  const catUpper = item.product.category_name.trim().toUpperCase();
  const supplierUpper = item.entries.map((e) => e.supplier_name.toUpperCase()).join(' ');
  const invoiceUpper = isInvoiceLookup
    ? item.entries.map((e) => (e.invoice_no ?? '').toUpperCase()).join(' ')
    : '';

  const textBag = `${kodeUpper} ${nameUpper} ${catUpper} ${supplierUpper} ${invoiceUpper}`;
  const boundaryBag = `${nameUpper} ${catUpper} ${supplierUpper}`;
  const tokens = cleanQ.replace(/^#/, '').split(/\s+/).filter(Boolean);

  for (const tok of tokens) {
    if (/^\d+$/.test(tok) && !isInvoiceLookup) {
      const reNum = new RegExp(`(?<!\\d)${escapeRegExp(tok)}(?!\\d)`);
      if (!kodeUpper.includes(tok) && !reNum.test(boundaryBag)) {
        return { matched: false, exactScore: 0 };
      }
    } else if (!textBag.includes(tok)) {
      return { matched: false, exactScore: 0 };
    }
  }

  let exactScore = 0;
  if (kodeUpper === cleanQ || nameUpper === cleanQ) {
    exactScore = 4;
  } else if (nameUpper.startsWith(cleanQ)) {
    exactScore = 3;
  } else if (nameUpper.includes(cleanQ)) {
    exactScore = 2;
  } else if (kodeUpper.startsWith(cleanQ) || supplierUpper.includes(cleanQ)) {
    exactScore = 1;
  }

  return { matched: true, exactScore };
}

function parseSupplierNote(notes: string | null | undefined, unitPrice: number): ParsedSupplierNote {
  if (!notes) {
    return {
      qtyLabel: null,
      hasExpenseAlloc: false,
      expenseLabel: null,
      expenseVal: 0,
      baseNotaLabel: null,
    };
  }

  const qtyMatch = notes.match(/Faktur\s+([\d.,]+)\s+([A-Za-z0-9]+)/i);
  const qtyNum = qtyMatch ? parseIndoDecimal(qtyMatch[1]) : 0;
  const qtyLabel =
    qtyMatch && qtyNum > 0 ? `${formatNumber(Math.round(qtyNum))} ${qtyMatch[2]}` : null;

  const allocMatch = notes.match(/\(incl\.\s*alokasi biaya\s*\+Rp\s*([^)]+)\)/i);
  if (!allocMatch) {
    return {
      qtyLabel,
      hasExpenseAlloc: false,
      expenseLabel: null,
      expenseVal: 0,
      baseNotaLabel: null,
    };
  }

  const expenseRaw = allocMatch[1].trim();
  const expenseVal = parseIndoDecimal(expenseRaw);
  const exactMatch = notes.match(/@\s*Rp\s*([\d.,]+)|→\s*Rp\s*([\d.,]+)/i);
  const exactVal = exactMatch ? parseIndoDecimal(exactMatch[1] ?? exactMatch[2] ?? '') : 0;
  const effectiveTotal = exactVal > 0 ? exactVal : unitPrice;
  const baseVal = effectiveTotal > expenseVal ? effectiveTotal - expenseVal : 0;

  return {
    qtyLabel,
    hasExpenseAlloc: expenseVal > 0,
    expenseLabel: expenseRaw,
    expenseVal,
    baseNotaLabel: baseVal > 0 ? formatFlexibleRp(baseVal) : null,
  };
}

/**
 * Administrator-only sub-menu comparing latest Accurate purchase invoice prices
 * across suppliers per product (ranking cheapest-to-expensive with price spread analytics).
 */
export function AdminSupplierPrices({
  payload = null,
  stockWorkspace = null,
  supplierPrices,
  loading = false,
  onSynced,
}: AdminSupplierPricesProps) {
  const [scope, setScope] = useState<MatrixScope>('HAS_SUPPLIER');
  const [viewMode, setViewMode] = useState<ViewMode>('COMPARISON');
  const [sortMode, setSortMode] = useState<SortMode>('NAME_ASC');
  const [catFilter, setCatFilter] = useState<string>('ALL');
  const [supplierFilter, setSupplierFilter] = useState<string>('ALL');
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [cutoffDate, setCutoffDate] = useState('2026-09-01');
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncProgress, setSyncProgress] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const searchId = useId();
  const cutoffId = useId();
  const supplierSelectId = useId();
  const sortSelectId = useId();
  const tableCaptionId = useId();
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    };
  }, []);

  // Group supplier rows per product and build sorted supplier directory (most products first)
  const { byProduct, allSuppliers } = useMemo(() => {
    const prodMap = new Map<string, Map<string, ProductSupplierPrice>>();
    const supMeta = new Map<string, { key: string; name: string; count: number }>();

    for (const row of supplierPrices) {
      if (!row.product_id || !row.supplier_key || row.unit_price <= 0) continue;
      let inner = prodMap.get(row.product_id);
      if (!inner) {
        inner = new Map<string, ProductSupplierPrice>();
        prodMap.set(row.product_id, inner);
      }
      inner.set(row.supplier_key, row);

      const prevSup = supMeta.get(row.supplier_key);
      if (prevSup) {
        prevSup.count += 1;
        if (row.supplier_name.trim()) prevSup.name = row.supplier_name.trim();
      } else {
        supMeta.set(row.supplier_key, {
          key: row.supplier_key,
          name: row.supplier_name.trim() || row.supplier_key,
          count: 1,
        });
      }
    }

    const sortedSuppliers = Array.from(supMeta.values()).sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.name.localeCompare(b.name);
    });
    return { byProduct: prodMap, allSuppliers: sortedSuppliers };
  }, [supplierPrices]);

  const activeProducts = useMemo<PricelistProduct[]>(() => {
    if (payload?.products) {
      return payload.products.filter((p) => p.is_active);
    }
    if (stockWorkspace?.items) {
      return stockWorkspace.items.map(
        (item): PricelistProduct => ({
          id: item.product_id,
          kode_barang: item.kode_barang,
          nama_produk: item.nama_produk,
          category_id: item.category_id,
          category_name: item.category_name,
          satuan: item.satuan,
          is_active: true,
          hpp_beli: null,
          nilai_satuan_accurate: null,
          penyesuaian_pasar_rp: null,
          ongkir_override_rp: null,
          ongkir_efektif_rp: null,
          hpp_efektif: null,
          tiers: [],
        })
      );
    }
    return [];
  }, [payload?.products, stockWorkspace?.items]);

  const categoriesList = useMemo(
    () => payload?.categories ?? stockWorkspace?.categories ?? [],
    [payload?.categories, stockWorkspace?.categories]
  );

  // Build per-product comparison summaries (cheapest, most expensive, spread Rp & %)
  const allSummaries = useMemo<ProductComparisonSummary[]>(() => {
    return activeProducts.map((product) => {
      const map = byProduct.get(product.id) ?? new Map<string, ProductSupplierPrice>();
      const entries = Array.from(map.values()).sort((a, b) => {
        const pCmp = Number(a.unit_price) - Number(b.unit_price);
        if (pCmp !== 0) return pCmp;
        return (b.invoice_date ?? '').localeCompare(a.invoice_date ?? '');
      });
      const cheapest = entries.length > 0 ? entries[0] : null;
      const mostExpensive = entries.length > 0 ? entries[entries.length - 1] : null;
      const minP = cheapest ? Number(cheapest.unit_price) : 0;
      const maxP = mostExpensive ? Number(mostExpensive.unit_price) : 0;
      const spreadRp = entries.length >= 2 ? Math.max(0, maxP - minP) : 0;
      const spreadPct = entries.length >= 2 && maxP > 0 ? (spreadRp / maxP) * 100 : 0;
      const latestDate = entries.reduce(
        (mx, e) => ((e.invoice_date ?? '') > mx ? (e.invoice_date ?? '') : mx),
        ''
      );

      return {
        product,
        entries,
        bySupplierKey: map,
        cheapest,
        mostExpensive,
        spreadRp,
        spreadPct,
        latestDate,
      };
    });
  }, [activeProducts, byProduct]);

  const counts = useMemo(() => {
    let hasSup = 0;
    let multiSup = 0;
    let topSpread: ProductComparisonSummary | null = null;
    for (const item of allSummaries) {
      if (item.entries.length > 0) hasSup += 1;
      if (item.entries.length >= 2) {
        multiSup += 1;
        if (!topSpread || item.spreadRp > topSpread.spreadRp) {
          topSpread = item;
        }
      }
    }
    return {
      hasSup,
      multiSup,
      allActive: activeProducts.length,
      topSpread,
    };
  }, [allSummaries, activeProducts.length]);

  const filteredSummaries = useMemo(() => {
    const scored: Array<{ item: ProductComparisonSummary; exactScore: number }> = [];
    const hasQuery = query.trim().length > 0;

    for (const item of allSummaries) {
      const { product, entries, bySupplierKey } = item;
      if (scope === 'HAS_SUPPLIER' && entries.length === 0) continue;
      if (scope === 'MULTI_SUPPLIER' && entries.length < 2) continue;
      if (catFilter !== 'ALL' && product.category_id !== catFilter) continue;
      if (supplierFilter !== 'ALL' && !bySupplierKey.has(supplierFilter)) continue;

      const matchRes = matchesSupplierSearch(item, query);
      if (!matchRes.matched) continue;
      scored.push({ item, exactScore: matchRes.exactScore });
    }

    scored.sort((a, b) => {
      if (hasQuery && b.exactScore !== a.exactScore) {
        return b.exactScore - a.exactScore;
      }
      if (sortMode === 'SPREAD_DESC') {
        if (b.item.spreadRp !== a.item.spreadRp) return b.item.spreadRp - a.item.spreadRp;
        if (b.item.entries.length !== a.item.entries.length) {
          return b.item.entries.length - a.item.entries.length;
        }
      } else if (sortMode === 'SUPPLIER_COUNT_DESC') {
        if (b.item.entries.length !== a.item.entries.length) {
          return b.item.entries.length - a.item.entries.length;
        }
        if (b.item.spreadRp !== a.item.spreadRp) return b.item.spreadRp - a.item.spreadRp;
      } else if (sortMode === 'LATEST_DATE_DESC') {
        const dCmp = b.item.latestDate.localeCompare(a.item.latestDate);
        if (dCmp !== 0) return dCmp;
      }
      return a.item.product.nama_produk.localeCompare(b.item.product.nama_produk);
    });

    return scored.map((s) => s.item);
  }, [allSummaries, scope, catFilter, supplierFilter, query, sortMode]);

  const liveSuggestions = useMemo(() => {
    if (!query.trim()) return [];
    const matches: Array<{ item: ProductComparisonSummary; exactScore: number }> = [];
    for (const item of allSummaries) {
      if (catFilter !== 'ALL' && item.product.category_id !== catFilter) continue;
      if (supplierFilter !== 'ALL' && !item.bySupplierKey.has(supplierFilter)) continue;
      const m = matchesSupplierSearch(item, query);
      if (m.matched) matches.push({ item, exactScore: m.exactScore });
    }
    matches.sort((a, b) => {
      if (b.exactScore !== a.exactScore) return b.exactScore - a.exactScore;
      if (b.item.entries.length !== a.item.entries.length) {
        return b.item.entries.length - a.item.entries.length;
      }
      return a.item.product.nama_produk.localeCompare(b.item.product.nama_produk);
    });
    return matches.slice(0, 8).map((m) => m.item);
  }, [allSummaries, catFilter, supplierFilter, query]);

  const visibleSuppliers = useMemo(() => {
    if (supplierFilter !== 'ALL') {
      return allSuppliers.filter((s) => s.key === supplierFilter);
    }
    const activeSupKeys = new Set<string>();
    for (const item of filteredSummaries) {
      for (const k of item.bySupplierKey.keys()) activeSupKeys.add(k);
    }
    if (activeSupKeys.size === 0) return allSuppliers;
    return allSuppliers.filter((s) => activeSupKeys.has(s.key));
  }, [allSuppliers, supplierFilter, filteredSummaries]);

  async function handleSyncSuppliers() {
    setSyncBusy(true);
    setSyncProgress('Menghubungi Accurate...');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await syncAccurateSupplierPricesChunked(cutoffDate, setSyncProgress);
      const summary = `Sync Supplier Accurate (${res.dbName}) selesai: ${formatNumber(
        res.invoicesScannedCount
      )} faktur dipindai sejak ${cutoffDate}, ${formatNumber(
        res.matchedProductCount
      )} barang & ${formatNumber(res.supplierCount)} supplier diperbarui (${formatNumber(
        res.upsertedCount
      )} data faktur).`;
      setStatusMsg(summary);
      await onSynced(summary);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menarik harga supplier dari Accurate.');
    } finally {
      setSyncBusy(false);
      setSyncProgress(null);
    }
  }

  async function handleExportExcel() {
    if (filteredSummaries.length === 0) return;
    setExportBusy(true);
    setErrorMsg(null);
    try {
      const XLSX = await import('xlsx');

      // Sheet 1: Comparison Summary per Product (clean 1-row-per-product overview)
      const comparisonRows = filteredSummaries.map((item, idx) => ({
        No: idx + 1,
        'Kode Barang': item.product.kode_barang,
        'Nama Barang': item.product.nama_produk,
        Kategori: item.product.category_name,
        'HPP Pricelist (Rp)': Number(item.product.hpp_beli ?? 0),
        'Jml Supplier': item.entries.length,
        'Supplier Termurah': item.cheapest?.supplier_name ?? '-',
        'Harga Termurah (Rp)': item.cheapest ? Number(item.cheapest.unit_price) : '-',
        'Supplier Termahal': item.entries.length >= 2 ? (item.mostExpensive?.supplier_name ?? '-') : '-',
        'Harga Termahal (Rp)':
          item.entries.length >= 2 && item.mostExpensive ? Number(item.mostExpensive.unit_price) : '-',
        'Selisih (Rp)': item.entries.length >= 2 ? item.spreadRp : 0,
        'Hemat (%)': item.entries.length >= 2 ? `${item.spreadPct.toFixed(1)}%` : '-',
        'Semua Penawaran': item.entries
          .map((e) => `${e.supplier_name}: Rp ${formatNumber(e.unit_price)} (${formatShortDate(e.invoice_date)})`)
          .join(' | '),
      }));

      // Sheet 2: Matrix format (Kode Barang | Nama Barang | Termurah | Selisih | Suppliers...)
      const supHeaders = visibleSuppliers.map((s) => s.name);
      const aoa: Array<Array<string | number>> = [
        ['', '', '', '', 'SUPPLIER', ...Array(Math.max(0, supHeaders.length - 1)).fill('')],
        ['KODE BARANG', 'NAMA BARANG', 'TERMURAH (RP)', 'SELISIH (RP)', ...supHeaders],
      ];

      const detailRows: Array<Record<string, string | number>> = [];

      for (const item of filteredSummaries) {
        const { product, bySupplierKey, cheapest, spreadRp } = item;
        const rowCells: Array<string | number> = [
          product.kode_barang,
          product.nama_produk,
          cheapest ? Number(cheapest.unit_price) : '-',
          item.entries.length >= 2 ? spreadRp : 0,
        ];
        for (const sup of visibleSuppliers) {
          const entry = bySupplierKey.get(sup.key);
          rowCells.push(entry ? Number(entry.unit_price) : '-');
          if (entry) {
            const noteInfo = parseSupplierNote(entry.notes, Number(entry.unit_price));
            detailRows.push({
              'Kode Barang': product.kode_barang,
              'Nama Barang': product.nama_produk,
              Kategori: product.category_name,
              Supplier: entry.supplier_name,
              'Harga Faktur Terakhir (Rp)': Number(entry.unit_price),
              'Alokasi Pengiriman (Rp/Pcs)': noteInfo.hasExpenseAlloc ? noteInfo.expenseVal : 0,
              'Qty Faktur': noteInfo.qtyLabel ?? '-',
              'No. Faktur': entry.invoice_no ?? '-',
              'Tanggal Faktur': entry.invoice_date ?? '-',
              Catatan: entry.notes ?? '-',
            });
          }
        }
        aoa.push(rowCells);
      }

      const wb = XLSX.utils.book_new();
      const wsComp = XLSX.utils.json_to_sheet(comparisonRows);
      wsComp['!cols'] = [
        { wch: 6 },
        { wch: 14 },
        { wch: 32 },
        { wch: 18 },
        { wch: 16 },
        { wch: 12 },
        { wch: 26 },
        { wch: 18 },
        { wch: 26 },
        { wch: 18 },
        { wch: 14 },
        { wch: 12 },
        { wch: 52 },
      ];
      XLSX.utils.book_append_sheet(wb, wsComp, 'Ringkasan Perbandingan');

      const wsMatrix = XLSX.utils.aoa_to_sheet(aoa);
      wsMatrix['!cols'] = [
        { wch: 14 },
        { wch: 34 },
        { wch: 15 },
        { wch: 14 },
        ...supHeaders.map((h) => ({ wch: Math.max(18, Math.min(28, h.length + 4)) })),
      ];
      XLSX.utils.book_append_sheet(wb, wsMatrix, 'Matriks Harga Supplier');

      if (detailRows.length > 0) {
        const wsDetail = XLSX.utils.json_to_sheet(detailRows);
        wsDetail['!cols'] = [
          { wch: 14 },
          { wch: 34 },
          { wch: 18 },
          { wch: 28 },
          { wch: 22 },
          { wch: 20 },
          { wch: 15 },
          { wch: 40 },
        ];
        XLSX.utils.book_append_sheet(wb, wsDetail, 'Rincian Faktur Supplier');
      }

      const dateTag = new Date().toISOString().slice(0, 10);
      XLSX.writeFile(wb, `Harga-Supplier-Eternal-${dateTag}.xlsx`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat file Excel.');
    } finally {
      setExportBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* KPI Overview Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
            Barang Terdata
          </p>
          <p className="mt-1 text-2xl font-bold text-gray-900">{formatNumber(counts.hasSup)}</p>
          <p className="mt-0.5 text-[11px] text-gray-500">
            dari {formatNumber(counts.allActive)} produk aktif
          </p>
        </div>

        <button
          type="button"
          onClick={() => setScope('MULTI_SUPPLIER')}
          className="rounded-xl border border-gray-200 bg-white p-4 text-left transition-colors hover:border-emerald-300 hover:bg-emerald-50/30"
        >
          <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
            Bisa Dibandingkan
          </p>
          <p className="mt-1 text-2xl font-bold text-emerald-700">
            {formatNumber(counts.multiSup)}
          </p>
          <p className="mt-0.5 text-[11px] text-gray-500">Memiliki ≥ 2 supplier berbeda</p>
        </button>

        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
            Supplier Tercatat
          </p>
          <p className="mt-1 text-2xl font-bold text-gray-900">
            {formatNumber(allSuppliers.length)}
          </p>
          <p className="mt-0.5 text-[11px] text-gray-500">Dari faktur sejak {cutoffDate}</p>
        </div>

        <button
          type="button"
          onClick={() => {
            setScope('MULTI_SUPPLIER');
            setSortMode('SPREAD_DESC');
          }}
          className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 text-left transition-colors hover:bg-emerald-50"
        >
          <div className="flex items-center justify-between gap-1">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
              Selisih Harga Terbesar
            </p>
            <TrendingDown className="h-3.5 w-3.5 text-emerald-700" />
          </div>
          {counts.topSpread ? (
            <>
              <p className="mt-1 text-2xl font-bold text-emerald-800">
                Rp {formatNumber(counts.topSpread.spreadRp)}
              </p>
              <p className="mt-0.5 truncate text-[11px] font-medium text-emerald-700">
                {counts.topSpread.product.nama_produk} ({formatPct(counts.topSpread.spreadPct)})
              </p>
            </>
          ) : (
            <>
              <p className="mt-1 text-2xl font-bold text-gray-400">—</p>
              <p className="mt-0.5 text-[11px] text-gray-500">Butuh minimal 2 supplier</p>
            </>
          )}
        </button>
      </div>

      {/* Filter & Action Toolbar */}
      <div className="rounded-xl border border-gray-200 bg-white p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-emerald-700" />
              <h2 className="text-base font-bold text-gray-900">
                Harga Supplier (Faktur Terakhir Accurate)
              </h2>
            </div>
            <p className="mt-1 max-w-2xl text-xs text-gray-600">
              Otomatis mengurutkan penawaran supplier dari{' '}
              <span className="font-semibold text-gray-800">termurah ke termahal</span> beserta
              selisih harganya. Diperbarui{' '}
              <span className="font-semibold text-emerald-700">
                otomatis setiap 15 menit (08:00–20:00 WIB)
              </span>{' '}
              serta jadwal harian 06:00 WIB, dan{' '}
              <span className="font-semibold text-gray-800">
                tidak mengubah HPP aktif di Master Pricelist
              </span>
              .
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5">
              <label htmlFor={cutoffId} className="whitespace-nowrap text-xs font-medium text-gray-600">
                Cut-off:
              </label>
              <input
                id={cutoffId}
                type="date"
                value={cutoffDate}
                onChange={(e) => setCutoffDate(e.target.value)}
                className="bg-transparent text-xs font-semibold text-gray-800 focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={handleSyncSuppliers}
              disabled={syncBusy}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncBusy ? 'animate-spin' : ''}`} />
              {syncBusy ? (syncProgress || 'Menarik dari Accurate...') : 'Sync Supplier dari Accurate'}
            </button>

            <button
              type="button"
              onClick={handleExportExcel}
              disabled={exportBusy || filteredSummaries.length === 0}
              className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-semibold text-gray-800 transition-colors hover:bg-gray-50 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5 text-emerald-700" />
              {exportBusy ? 'Menyiapkan...' : 'Unduh Excel'}
            </button>
          </div>
        </div>

        {statusMsg && (
          <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
            {statusMsg}
          </div>
        )}

        {errorMsg && (
          <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
            {errorMsg}
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setScope('HAS_SUPPLIER')}
              className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                scope === 'HAS_SUPPLIER'
                  ? 'border-gray-900 bg-gray-900 text-white'
                  : 'border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100'
              }`}
            >
              Ada Data Supplier ({formatNumber(counts.hasSup)})
            </button>
            <button
              type="button"
              onClick={() => setScope('MULTI_SUPPLIER')}
              className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                scope === 'MULTI_SUPPLIER'
                  ? 'border-gray-900 bg-gray-900 text-white'
                  : 'border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100'
              }`}
            >
              Bisa Dibandingkan ≥ 2 Supplier ({formatNumber(counts.multiSup)})
            </button>
            <button
              type="button"
              onClick={() => setScope('ALL_ACTIVE')}
              className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                scope === 'ALL_ACTIVE'
                  ? 'border-gray-900 bg-gray-900 text-white'
                  : 'border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100'
              }`}
            >
              Semua Produk Aktif ({formatNumber(counts.allActive)})
            </button>
          </div>

          <div
            role="group"
            aria-label="Mode tampilan"
            className="inline-flex rounded-lg border border-gray-200 bg-gray-100 p-0.5"
          >
            <button
              type="button"
              onClick={() => setViewMode('COMPARISON')}
              aria-pressed={viewMode === 'COMPARISON'}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                viewMode === 'COMPARISON'
                  ? 'bg-white text-emerald-800 shadow-xs'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              Perbandingan Rapi
            </button>
            <button
              type="button"
              onClick={() => setViewMode('MATRIX')}
              aria-pressed={viewMode === 'MATRIX'}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                viewMode === 'MATRIX'
                  ? 'bg-white text-emerald-800 shadow-xs'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              Tabel Matriks
            </button>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-12 md:items-center">
          <div className="relative md:col-span-5">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
            <input
              id={searchId}
              type="text"
              value={query}
              onFocus={() => {
                if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
                setSearchFocused(true);
              }}
              onBlur={() => {
                if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
                blurTimerRef.current = setTimeout(() => setSearchFocused(false), 150);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setSearchFocused(false);
              }}
              onChange={(e) => {
                setQuery(e.target.value);
                setSearchFocused(true);
              }}
              placeholder="Ketik langsung nama barang, kode, supplier (atau #no.faktur)..."
              aria-label="Cari produk atau supplier"
              autoComplete="off"
              className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-8 text-xs text-gray-900 placeholder:text-gray-400 focus:border-emerald-700 focus:outline-none"
            />
            {query && (
              <button
                type="button"
                aria-label="Bersihkan pencarian"
                onClick={() => {
                  setQuery('');
                  setSearchFocused(false);
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}

            {searchFocused && query.trim().length > 0 && (
              <div
                role="listbox"
                aria-label="Saran live search produk"
                className="absolute left-0 right-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg"
              >
                {liveSuggestions.length === 0 ? (
                  <div className="px-3 py-2.5 text-xs text-gray-500">
                    Tidak ada barang atau supplier yang cocok dengan &ldquo;{query.trim()}&rdquo;.
                  </div>
                ) : (
                  liveSuggestions.map((s) => (
                    <button
                      key={s.product.id}
                      type="button"
                      role="option"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setQuery(s.product.nama_produk);
                        if (s.entries.length === 0 && scope !== 'ALL_ACTIVE') {
                          setScope('ALL_ACTIVE');
                        }
                        setSearchFocused(false);
                      }}
                      className="flex w-full items-center justify-between gap-2 border-b border-gray-100 px-3 py-2 text-left text-xs last:border-none hover:bg-emerald-50/70"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-gray-900">
                          {s.product.nama_produk}
                        </p>
                        <p className="text-[11px] text-gray-500">
                          {s.product.kode_barang} • {s.product.category_name}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        {s.cheapest ? (
                          <>
                            <p className="font-mono text-xs font-bold text-emerald-700">
                              Rp {formatNumber(s.cheapest.unit_price)}
                            </p>
                            <p className="text-[10px] text-gray-500">
                              {s.entries.length} supplier
                            </p>
                          </>
                        ) : (
                          <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium text-gray-500">
                            Belum ada faktur
                          </span>
                        )}
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 md:col-span-4">
            <label
              htmlFor={supplierSelectId}
              className="whitespace-nowrap text-xs font-semibold text-gray-600"
            >
              Supplier:
            </label>
            <select
              id={supplierSelectId}
              value={supplierFilter}
              onChange={(e) => setSupplierFilter(e.target.value)}
              className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs font-medium text-gray-800 focus:border-emerald-700 focus:outline-none"
            >
              <option value="ALL">
                Semua Supplier ({formatNumber(allSuppliers.length)})
              </option>
              {allSuppliers.map((sup) => (
                <option key={sup.key} value={sup.key}>
                  {sup.name} ({formatNumber(sup.count)} brg)
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2 md:col-span-3">
            <ArrowDownUp className="h-3.5 w-3.5 shrink-0 text-gray-400" />
            <label htmlFor={sortSelectId} className="sr-only">
              Urutkan
            </label>
            <select
              id={sortSelectId}
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs font-medium text-gray-800 focus:border-emerald-700 focus:outline-none"
            >
              <option value="NAME_ASC">Urut: Nama Barang A–Z</option>
              <option value="SPREAD_DESC">Urut: Selisih Harga Terbesar</option>
              <option value="SUPPLIER_COUNT_DESC">Urut: Supplier Terbanyak</option>
              <option value="LATEST_DATE_DESC">Urut: Faktur Terbaru</option>
            </select>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setCatFilter('ALL')}
              className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                catFilter === 'ALL'
                  ? 'bg-emerald-700 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              Semua Kategori
            </button>
            {categoriesList.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCatFilter(cat.id)}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                  catFilter === cat.id
                    ? 'bg-emerald-700 text-white'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>

          <p className="text-xs text-gray-500">
            Menampilkan <span className="font-bold text-gray-800">{formatNumber(filteredSummaries.length)}</span>{' '}
            barang • <span className="font-bold text-gray-800">{formatNumber(visibleSuppliers.length)}</span>{' '}
            supplier
          </p>
        </div>
      </div>

      {/* Main Content */}
      {loading ? (
        <div className="rounded-xl border border-gray-200 bg-white p-8 text-center text-xs text-gray-500">
          Memuat data harga supplier...
        </div>
      ) : filteredSummaries.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center">
          <p className="text-sm font-semibold text-gray-800">
            Belum ada data harga supplier yang cocok dengan filter ini.
          </p>
          <p className="mt-1 text-xs text-gray-500">
            Klik tombol <span className="font-semibold text-emerald-700">Sync Supplier dari Accurate</span>{' '}
            di atas untuk menarik harga faktur terakhir tiap supplier sejak {cutoffDate}.
          </p>
        </div>
      ) : viewMode === 'COMPARISON' ? (
        <div className="space-y-3">
          {filteredSummaries.map((item) => {
            const { product, entries, cheapest, mostExpensive, spreadRp, spreadPct } = item;
            const currentHpp = Number(product.hpp_beli ?? 0);
            const minPrice = cheapest ? Number(cheapest.unit_price) : 0;
            const hppDiffFromMin = currentHpp > 0 && minPrice > 0 ? minPrice - currentHpp : 0;

            return (
              <article
                key={product.id}
                className="rounded-xl border border-gray-200 bg-white p-4 transition-colors hover:border-gray-300"
              >
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  {/* Left: Product identity + HPP & Comparison summary */}
                  <div className="min-w-0 lg:w-[340px] lg:shrink-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-gray-100 px-2 py-0.5 font-mono text-[11px] font-bold text-gray-700">
                        {product.kode_barang}
                      </span>
                      <span className="rounded bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-600">
                        {product.category_name}
                      </span>
                      {entries.length >= 2 && (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                          {entries.length} Supplier
                        </span>
                      )}
                    </div>

                    <h3 className="mt-1.5 text-sm font-bold text-gray-900">
                      {product.nama_produk}
                    </h3>

                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600">
                      <span>
                        HPP Pricelist:{' '}
                        <strong className="text-gray-900">
                          {currentHpp > 0 ? `Rp ${formatNumber(currentHpp)}` : 'Belum diisi'}
                        </strong>
                      </span>
                      {currentHpp > 0 && minPrice > 0 && hppDiffFromMin < 0 && (
                        <span className="font-semibold text-emerald-700">
                          Termurah {formatNumber(Math.abs(hppDiffFromMin))} di bawah HPP
                        </span>
                      )}
                      {currentHpp > 0 && minPrice > 0 && hppDiffFromMin > 0 && (
                        <span className="font-semibold text-amber-700">
                          Termurah +{formatNumber(hppDiffFromMin)} di atas HPP
                        </span>
                      )}
                    </div>

                    {/* Spread comparison bar */}
                    {entries.length >= 2 && cheapest && mostExpensive ? (
                      <div className="mt-2.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-gray-700">
                            Termurah{' '}
                            <strong className="font-mono text-emerald-800">
                              Rp {formatNumber(cheapest.unit_price)}
                            </strong>{' '}
                            vs Termahal{' '}
                            <strong className="font-mono text-gray-900">
                              Rp {formatNumber(mostExpensive.unit_price)}
                            </strong>
                          </span>
                          <span className="rounded bg-emerald-700 px-2 py-0.5 text-[11px] font-bold text-white">
                            {spreadRp > 0
                              ? `Selisih Rp ${formatNumber(spreadRp)} (${formatPct(spreadPct)})`
                              : 'Harga Sama'}
                          </span>
                        </div>
                      </div>
                    ) : cheapest ? (
                      <div className="mt-2.5 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-600">
                        Baru 1 supplier tercatat:{' '}
                        <strong className="font-mono text-gray-900">
                          Rp {formatNumber(cheapest.unit_price)}
                        </strong>
                      </div>
                    ) : (
                      <div className="mt-2.5 rounded-lg border border-dashed border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-400">
                        Belum ada faktur pembelian Accurate sejak {cutoffDate}.
                      </div>
                    )}
                  </div>

                  {/* Right: Ranked supplier cards (Cheapest #1 -> Most expensive) */}
                  <div className="min-w-0 flex-1">
                    {entries.length > 0 ? (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                        {entries.map((entry, idx) => {
                          const price = Number(entry.unit_price);
                          const diffFromMin = price - minPrice;
                          const diffPct = minPrice > 0 ? (diffFromMin / minPrice) * 100 : 0;
                          const isCheapest = idx === 0 || diffFromMin === 0;
                          const isSelectedSup =
                            supplierFilter !== 'ALL' && entry.supplier_key === supplierFilter;
                          const noteInfo = parseSupplierNote(entry.notes, price);

                          return (
                            <div
                              key={entry.id}
                              title={entry.notes ?? undefined}
                              className={`rounded-lg border p-3 transition-colors ${
                                isSelectedSup
                                  ? 'border-emerald-600 bg-emerald-50 ring-1 ring-emerald-500'
                                  : isCheapest
                                    ? 'border-emerald-300 bg-emerald-50/60'
                                    : 'border-gray-200 bg-gray-50/50'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span
                                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                        isCheapest
                                          ? 'bg-emerald-700 text-white'
                                          : 'bg-gray-200 text-gray-700'
                                      }`}
                                    >
                                      {isCheapest ? (entries.length >= 2 ? 'Termurah' : '#1') : `#${idx + 1}`}
                                    </span>
                                    {diffFromMin > 0 && (
                                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                        +Rp {formatNumber(diffFromMin)} (+{formatPct(diffPct)})
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-1 truncate text-xs font-bold text-gray-900">
                                    {entry.supplier_name}
                                  </p>
                                </div>

                                <div className="shrink-0 text-right">
                                  <p
                                    className={`font-mono text-base font-bold ${
                                      isCheapest ? 'text-emerald-800' : 'text-gray-900'
                                    }`}
                                  >
                                    Rp {formatNumber(price)}
                                  </p>
                                </div>
                              </div>

                              {noteInfo.hasExpenseAlloc && noteInfo.expenseLabel && (
                                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 rounded bg-sky-50 px-2 py-1 text-[10px] text-sky-900">
                                  <span className="font-bold text-sky-800">
                                    Incl. Pengiriman +Rp {noteInfo.expenseLabel}
                                  </span>
                                  {noteInfo.baseNotaLabel && (
                                    <span className="text-sky-700">
                                      (Nota Rp {noteInfo.baseNotaLabel})
                                    </span>
                                  )}
                                </div>
                              )}

                              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-gray-500">
                                <span className="truncate font-mono">
                                  {entry.invoice_no ? `#${entry.invoice_no}` : 'Faktur'}
                                  {noteInfo.qtyLabel ? ` • ${noteInfo.qtyLabel}` : ''}
                                </span>
                                <span className="shrink-0">{formatShortDate(entry.invoice_date)}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        /* Matrix View: Sticky Kode & Nama + Termurah & Selisih + Most-frequent Suppliers first */
        <div className="table-wrapper">
          <table
            className="pricelist-table supplier-matrix-table adaptive-mobile"
            aria-labelledby={tableCaptionId}
          >
            <caption id={tableCaptionId} className="sr-only">
              Tabel matriks perbandingan harga beli terakhir per barang dan supplier
            </caption>
            <thead>
              <tr>
                <th scope="col" className="sticky-code-col">
                  Kode Barang
                </th>
                <th scope="col" className="sticky-name-col">
                  Nama Barang
                </th>
                <th scope="col" className="min-w-[165px] bg-emerald-50/70">
                  <div className="font-bold text-emerald-900">Termurah</div>
                  <div className="text-[11px] font-normal text-emerald-700">Rekomendasi beli</div>
                </th>
                <th scope="col" className="min-w-[130px]">
                  <div className="font-bold text-gray-900">Selisih</div>
                  <div className="text-[11px] font-normal text-gray-500">Max vs Min</div>
                </th>
                {visibleSuppliers.map((sup) => (
                  <th key={sup.key} scope="col" className="min-w-[165px]">
                    <div className="font-bold leading-snug text-gray-900">{sup.name}</div>
                    <div className="text-[11px] font-normal text-gray-500">
                      {formatNumber(sup.count)} barang
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredSummaries.map((item) => {
                const { product, entries, bySupplierKey, cheapest, spreadRp, spreadPct } = item;
                const minPrice = cheapest ? Number(cheapest.unit_price) : null;

                return (
                  <tr key={product.id}>
                    <td
                      data-label="Kode Barang"
                      className="sticky-code-col font-mono text-xs font-semibold text-gray-700"
                    >
                      {product.kode_barang}
                    </td>
                    <th scope="row" className="sticky-name-col">
                      <div className="font-semibold text-gray-900">{product.nama_produk}</div>
                      <div className="mt-0.5 text-[11px] font-normal text-gray-500">
                        {product.category_name} • HPP:{' '}
                        <span className="font-semibold text-gray-700">
                          {product.hpp_beli && product.hpp_beli > 0
                            ? `Rp ${formatNumber(product.hpp_beli)}`
                            : 'Belum diisi'}
                        </span>
                      </div>
                    </th>
                    <td data-label="Termurah" className="bg-emerald-50/40">
                      {cheapest ? (
                        <div className="flex flex-col items-end">
                          <span className="font-mono text-sm font-bold text-emerald-800">
                            Rp {formatNumber(cheapest.unit_price)}
                          </span>
                          <span className="max-w-[155px] truncate text-[11px] font-medium text-emerald-700">
                            {cheapest.supplier_name}
                          </span>
                        </div>
                      ) : (
                        <span className="text-gray-300">-</span>
                      )}
                    </td>
                    <td data-label="Selisih">
                      {entries.length >= 2 ? (
                        <div className="flex flex-col items-end">
                          <span className="font-mono text-xs font-bold text-gray-900">
                            Rp {formatNumber(spreadRp)}
                          </span>
                          <span className="text-[11px] font-semibold text-emerald-700">
                            {formatPct(spreadPct)}
                          </span>
                        </div>
                      ) : (
                        <span className="text-gray-300">—</span>
                      )}
                    </td>
                    {visibleSuppliers.map((sup) => {
                      const entry = bySupplierKey.get(sup.key);
                      const isCheapest =
                        entry != null && minPrice !== null && Number(entry.unit_price) === minPrice;
                      const diff = entry && minPrice !== null ? Number(entry.unit_price) - minPrice : 0;
                      const noteInfo = entry ? parseSupplierNote(entry.notes, Number(entry.unit_price)) : null;

                      return (
                        <td
                          key={sup.key}
                          data-label={sup.name}
                          title={entry?.notes ?? undefined}
                          className={isCheapest ? 'bg-emerald-50/70' : undefined}
                        >
                          {entry ? (
                            <div className="flex flex-col items-end">
                              <div className="flex items-center gap-1.5">
                                {isCheapest && entries.length >= 2 && (
                                  <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                                    Termurah
                                  </span>
                                )}
                                {diff > 0 && (
                                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                    +{formatNumber(diff)}
                                  </span>
                                )}
                                <span
                                  className={`font-mono text-sm font-bold ${
                                    isCheapest ? 'text-emerald-800' : 'text-gray-900'
                                  }`}
                                >
                                  {formatNumber(entry.unit_price)}
                                </span>
                              </div>
                              <div className="mt-0.5 text-[11px] text-gray-500">
                                {entry.invoice_no ? `#${entry.invoice_no}` : 'Faktur'}{' '}
                                • {formatShortDate(entry.invoice_date)}
                              </div>
                              {noteInfo?.hasExpenseAlloc && noteInfo.expenseLabel && (
                                <div className="mt-0.5 text-[10px] font-semibold text-sky-700">
                                  Incl. kirim +Rp {noteInfo.expenseLabel}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-gray-300">-</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
