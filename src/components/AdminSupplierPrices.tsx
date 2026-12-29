import { useId, useMemo, useState } from 'react';
import { Building2, Download, RefreshCw, Search } from 'lucide-react';
import type { PricelistPayload, ProductSupplierPrice } from '../types/pricing';
import { syncAccurateSupplierPrices } from '../services/pricelistService';
import { formatNumber } from '../utils/pricing';

interface AdminSupplierPricesProps {
  payload: PricelistPayload;
  supplierPrices: ProductSupplierPrice[];
  loading?: boolean;
  onSynced: (message: string) => Promise<void> | void;
}

type MatrixScope = 'HAS_SUPPLIER' | 'MULTI_SUPPLIER' | 'ALL_ACTIVE';

function formatShortDate(isoDate: string | null): string {
  if (!isoDate) return '-';
  const clean = isoDate.slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  return `${parts[2]}/${parts[1]}/${parts[0].slice(2)}`;
}

/**
 * Administrator-only sub-menu showing a comparison matrix of latest Accurate
 * purchase invoice prices per (Product, Supplier) without altering active pricelist HPP.
 */
export function AdminSupplierPrices({
  payload,
  supplierPrices,
  loading = false,
  onSynced,
}: AdminSupplierPricesProps) {
  const [scope, setScope] = useState<MatrixScope>('HAS_SUPPLIER');
  const [catFilter, setCatFilter] = useState<string>('ALL');
  const [supplierFilter, setSupplierFilter] = useState<string>('ALL');
  const [query, setQuery] = useState('');
  const [cutoffDate, setCutoffDate] = useState('2026-09-01');
  const [syncBusy, setSyncBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const searchId = useId();
  const cutoffId = useId();
  const supplierSelectId = useId();
  const tableCaptionId = useId();

  // Map: product_id -> Map<supplier_key, ProductSupplierPrice>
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
        // Prefer latest casing / non-empty name
        if (row.supplier_name.trim()) prevSup.name = row.supplier_name.trim();
      } else {
        supMeta.set(row.supplier_key, {
          key: row.supplier_key,
          name: row.supplier_name.trim() || row.supplier_key,
          count: 1,
        });
      }
    }

    const sortedSuppliers = Array.from(supMeta.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    return { byProduct: prodMap, allSuppliers: sortedSuppliers };
  }, [supplierPrices]);

  const activeProducts = useMemo(
    () => payload.products.filter((p) => p.is_active),
    [payload.products]
  );

  const counts = useMemo(() => {
    let hasSup = 0;
    let multiSup = 0;
    for (const p of activeProducts) {
      const sz = byProduct.get(p.id)?.size ?? 0;
      if (sz > 0) hasSup += 1;
      if (sz >= 2) multiSup += 1;
    }
    return {
      hasSup,
      multiSup,
      allActive: activeProducts.length,
    };
  }, [activeProducts, byProduct]);

  const filteredProducts = useMemo(() => {
    const kw = query.trim().toUpperCase().split(/\s+/).filter(Boolean);
    return activeProducts
      .filter((p) => {
        const supMap = byProduct.get(p.id);
        const supCount = supMap?.size ?? 0;
        if (scope === 'HAS_SUPPLIER' && supCount === 0) return false;
        if (scope === 'MULTI_SUPPLIER' && supCount < 2) return false;
        if (catFilter !== 'ALL' && p.category_id !== catFilter) return false;
        if (supplierFilter !== 'ALL' && !supMap?.has(supplierFilter)) return false;

        if (kw.length === 0) return true;
        const supNames = supMap
          ? Array.from(supMap.values())
              .map((s) => `${s.supplier_name} ${s.invoice_no ?? ''}`)
              .join(' ')
          : '';
        const hay = `${p.kode_barang} ${p.nama_produk} ${p.category_name} ${supNames}`.toUpperCase();
        return kw.every((k) => hay.includes(k));
      })
      .sort((a, b) => a.nama_produk.localeCompare(b.nama_produk));
  }, [activeProducts, byProduct, scope, catFilter, supplierFilter, query]);

  const visibleSuppliers = useMemo(() => {
    if (supplierFilter !== 'ALL') {
      return allSuppliers.filter((s) => s.key === supplierFilter);
    }
    // Keep only suppliers that have at least one price among filteredProducts (or all if empty)
    const activeSupKeys = new Set<string>();
    for (const p of filteredProducts) {
      const map = byProduct.get(p.id);
      if (!map) continue;
      for (const k of map.keys()) activeSupKeys.add(k);
    }
    if (activeSupKeys.size === 0) return allSuppliers;
    return allSuppliers.filter((s) => activeSupKeys.has(s.key));
  }, [allSuppliers, supplierFilter, filteredProducts, byProduct]);

  async function handleSyncSuppliers() {
    setSyncBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await syncAccurateSupplierPrices(cutoffDate);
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
    }
  }

  async function handleExportExcel() {
    if (filteredProducts.length === 0) return;
    setExportBusy(true);
    setErrorMsg(null);
    try {
      const XLSX = await import('xlsx');

      // Sheet 1: Matrix format (mirrors Kode Barang | Nama Barang | Supplier A | Supplier B | ...)
      const supHeaders = visibleSuppliers.map((s) => s.name);
      const aoa: Array<Array<string | number>> = [
        ['', '', 'SUPPLIER', ...Array(Math.max(0, supHeaders.length - 1)).fill('')],
        ['KODE BARANG', 'NAMA BARANG', ...supHeaders],
      ];

      const detailRows: Array<Record<string, string | number>> = [];

      for (const p of filteredProducts) {
        const supMap = byProduct.get(p.id);
        const rowCells: Array<string | number> = [p.kode_barang, p.nama_produk];
        for (const sup of visibleSuppliers) {
          const item = supMap?.get(sup.key);
          rowCells.push(item ? Number(item.unit_price) : '-');
          if (item) {
            detailRows.push({
              'Kode Barang': p.kode_barang,
              'Nama Barang': p.nama_produk,
              Kategori: p.category_name,
              Supplier: item.supplier_name,
              'Harga Faktur Terakhir (Rp)': Number(item.unit_price),
              'No. Faktur': item.invoice_no ?? '-',
              'Tanggal Faktur': item.invoice_date ?? '-',
              Catatan: item.notes ?? '-',
            });
          }
        }
        aoa.push(rowCells);
      }

      const wb = XLSX.utils.book_new();
      const wsMatrix = XLSX.utils.aoa_to_sheet(aoa);
      wsMatrix['!cols'] = [
        { wch: 15 },
        { wch: 36 },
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
      <div className="rounded-xl border border-gray-200 bg-white p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-emerald-700" />
              <h2 className="text-base font-bold text-gray-900">
                Harga Supplier (Faktur Terakhir Accurate)
              </h2>
            </div>
            <p className="mt-1 text-xs text-gray-600 max-w-2xl">
              Perbandingan harga beli faktur terbaru per supplier untuk memudahkan pencarian{' '}
              <span className="font-semibold text-gray-800">&ldquo;beli di mana &amp; berapa&rdquo;</span>.
              Data diperbarui otomatis saat ada faktur pembelian Accurate dan{' '}
              <span className="font-semibold text-gray-800">
                tidak mengubah HPP aktif di Master Pricelist
              </span>
              .
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5 rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5">
              <label htmlFor={cutoffId} className="text-xs font-medium text-gray-600 whitespace-nowrap">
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
              {syncBusy ? 'Menarik dari Accurate...' : 'Sync Supplier dari Accurate'}
            </button>

            <button
              type="button"
              onClick={handleExportExcel}
              disabled={exportBusy || filteredProducts.length === 0}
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

        <div className="mt-4 flex flex-wrap gap-2">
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

        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-12 md:items-center">
          <div className="relative md:col-span-5">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
            <input
              id={searchId}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari nama barang, kode barang, atau supplier..."
              aria-label="Cari produk atau supplier"
              className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-xs text-gray-900 placeholder:text-gray-400 focus:border-emerald-700 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2 md:col-span-4">
            <label
              htmlFor={supplierSelectId}
              className="text-xs font-semibold text-gray-600 whitespace-nowrap"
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

          <div className="text-xs text-gray-500 md:col-span-3 md:text-right">
            Menampilkan <span className="font-bold text-gray-800">{formatNumber(filteredProducts.length)}</span>{' '}
            barang • <span className="font-bold text-gray-800">{formatNumber(visibleSuppliers.length)}</span>{' '}
            supplier
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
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
          {payload.categories.map((cat) => (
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
      </div>

      {loading ? (
        <div className="rounded-xl border border-gray-200 bg-white p-8 text-center text-xs text-gray-500">
          Memuat data harga supplier...
        </div>
      ) : filteredProducts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center">
          <p className="text-sm font-semibold text-gray-800">
            Belum ada data harga supplier yang cocok dengan filter ini.
          </p>
          <p className="mt-1 text-xs text-gray-500">
            Klik tombol <span className="font-semibold text-emerald-700">Sync Supplier dari Accurate</span>{' '}
            di atas untuk menarik harga faktur terakhir tiap supplier sejak {cutoffDate}.
          </p>
        </div>
      ) : (
        <div className="table-wrapper">
          <table className="pricelist-table supplier-matrix-table adaptive-mobile" aria-labelledby={tableCaptionId}>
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
                {visibleSuppliers.map((sup) => (
                  <th key={sup.key} scope="col" className="min-w-[160px]">
                    <div className="font-bold text-gray-900 leading-snug">{sup.name}</div>
                    <div className="text-[11px] font-normal text-gray-500">
                      {formatNumber(sup.count)} barang
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredProducts.map((product) => {
                const supMap = byProduct.get(product.id);
                const prices = supMap
                  ? Array.from(supMap.values()).map((r) => Number(r.unit_price))
                  : [];
                const minPrice = prices.length >= 2 ? Math.min(...prices) : null;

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
                        {product.category_name} • HPP Pricelist:{' '}
                        <span className="font-semibold text-gray-700">
                          {product.hpp_beli && product.hpp_beli > 0
                            ? `Rp ${formatNumber(product.hpp_beli)}`
                            : 'Belum diisi'}
                        </span>
                      </div>
                    </th>
                    {visibleSuppliers.map((sup) => {
                      const entry = supMap?.get(sup.key);
                      const isCheapest =
                        entry != null && minPrice !== null && Number(entry.unit_price) === minPrice;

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
                                {isCheapest && (
                                  <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                                    Termurah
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
