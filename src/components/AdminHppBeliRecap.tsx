import { useId, useMemo, useState } from 'react';
import { Download, FileSpreadsheet, Search } from 'lucide-react';
import type { PricelistPayload } from '../types/pricing';
import { formatHppSourceLabel, formatNumber, formatUnitCost } from '../utils/pricing';

interface AdminHppBeliRecapProps {
  payload: PricelistPayload;
}

type RecapScope = 'PRICELIST_USED' | 'ALL_ACTIVE' | 'MISSING_HPP';

/**
 * Administrator-only sub-menu listing Kode Barang, Nama Barang, and pure HPP Beli
 * used by the pricelist (excluding Pengaman Harga / HPP Efektif) with Excel export.
 */
export function AdminHppBeliRecap({ payload }: AdminHppBeliRecapProps) {
  const [scope, setScope] = useState<RecapScope>('PRICELIST_USED');
  const [catFilter, setCatFilter] = useState<string>('ALL');
  const [query, setQuery] = useState('');
  const [exportBusy, setExportBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const searchId = useId();
  const tableCaptionId = useId();

  const counts = useMemo(() => {
    const active = payload.products.filter((p) => p.is_active);
    const used = active.filter((p) => (p.hpp_beli ?? 0) > 0);
    const missing = active.filter((p) => (p.hpp_beli ?? 0) <= 0);
    return {
      used: used.length,
      allActive: active.length,
      missing: missing.length,
    };
  }, [payload.products]);

  const rows = useMemo(() => {
    const kw = query.trim().toUpperCase().split(/\s+/).filter(Boolean);
    return payload.products
      .filter((p) => {
        if (!p.is_active) return false;
        const hpp = p.hpp_beli ?? 0;
        if (scope === 'PRICELIST_USED' && hpp <= 0) return false;
        if (scope === 'MISSING_HPP' && hpp > 0) return false;
        if (catFilter !== 'ALL' && p.category_id !== catFilter) return false;
        if (kw.length === 0) return true;
        const hay = `${p.kode_barang} ${p.nama_produk} ${p.category_name}`.toUpperCase();
        return kw.every((k) => hay.includes(k));
      })
      .sort((a, b) => a.nama_produk.localeCompare(b.nama_produk));
  }, [payload.products, scope, catFilter, query]);

  async function handleExportExcel() {
    if (rows.length === 0) return;
    setExportBusy(true);
    setErrorMsg(null);
    try {
      const XLSX = await import('xlsx');
      const scopeLabel =
        scope === 'PRICELIST_USED'
          ? 'Dipakai di Pricelist (HPP Beli > 0)'
          : scope === 'ALL_ACTIVE'
            ? 'Semua Produk Aktif'
            : 'Produk Aktif HPP = 0';

      const dataRows = rows.map((p, idx) => ({
        No: idx + 1,
        'Kode Barang': p.kode_barang,
        'Nama Barang': p.nama_produk,
        Kategori: p.category_name,
        Satuan: p.satuan || 'Pcs',
        'HPP Beli (Rp)': Number(p.hpp_beli ?? 0),
        'Sumber HPP': formatHppSourceLabel(p.hpp_source) ?? '-',
      }));

      const hppVals = rows.map((p) => Number(p.hpp_beli ?? 0)).filter((v) => v > 0);
      const summaryRows = [
        { Indikator: 'Tanggal Unduh', Nilai: new Date().toLocaleString('id-ID') },
        { Indikator: 'Cakupan Data', Nilai: scopeLabel },
        {
          Indikator: 'Kategori',
          Nilai:
            catFilter === 'ALL'
              ? 'Semua Kategori'
              : payload.categories.find((c) => c.id === catFilter)?.name ?? catFilter,
        },
        { Indikator: 'Kata Kunci Pencarian', Nilai: query.trim() || '-' },
        { Indikator: 'Jumlah Barang', Nilai: rows.length },
        {
          Indikator: 'HPP Beli Minimum (Rp)',
          Nilai: hppVals.length > 0 ? Math.min(...hppVals) : 0,
        },
        {
          Indikator: 'HPP Beli Maksimum (Rp)',
          Nilai: hppVals.length > 0 ? Math.max(...hppVals) : 0,
        },
        {
          Indikator: 'Catatan',
          Nilai: 'Nilai HPP Beli murni (tidak termasuk Pengaman Harga / bukan HPP Efektif)',
        },
      ];

      const wb = XLSX.utils.book_new();
      const wsData = XLSX.utils.json_to_sheet(dataRows);
      wsData['!cols'] = [
        { wch: 5 },
        { wch: 16 },
        { wch: 42 },
        { wch: 22 },
        { wch: 10 },
        { wch: 16 },
        { wch: 22 },
      ];
      XLSX.utils.book_append_sheet(wb, wsData, 'HPP Beli');

      const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
      wsSummary['!cols'] = [{ wch: 28 }, { wch: 56 }];
      XLSX.utils.book_append_sheet(wb, wsSummary, 'Ringkasan');

      const dateStamp = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
      XLSX.writeFile(wb, `Rekap-HPP-Beli-Eternal-${dateStamp}.xlsx`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat file Excel.');
    } finally {
      setExportBusy(false);
    }
  }

  return (
    <section aria-labelledby="hpp-recap-heading" className="space-y-4">
      <div className="apple-card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              id="hpp-recap-heading"
              className="text-xl font-bold tracking-[-0.02em] text-[var(--ink-primary)]"
            >
              Rekap HPP Beli Pricelist
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--brand-50)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--brand-700)]">
              <FileSpreadsheet className="h-3 w-3" aria-hidden="true" />
              {rows.length} Produk
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--ink-muted)]">
            Berisi Kode Barang, Nama Barang, dan HPP Beli murni yang digunakan di pricelist
            (tanpa Pengaman Harga / bukan HPP Efektif), siap diunduh ke Excel.
          </p>
        </div>

        <button
          type="button"
          disabled={exportBusy || rows.length === 0}
          onClick={() => void handleExportExcel()}
          className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-full bg-[var(--brand-700)] px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[var(--brand-600)] disabled:opacity-50"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          {exportBusy ? 'Menyiapkan Excel...' : `Unduh Excel (${rows.length} Produk)`}
        </button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-[var(--danger-50)] p-3 text-xs font-semibold text-[var(--danger-600)]"
        >
          {errorMsg}
        </div>
      )}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter cakupan HPP Beli">
          {(
            [
              { id: 'PRICELIST_USED', label: `Dipakai di Pricelist (${counts.used})` },
              { id: 'ALL_ACTIVE', label: `Semua Aktif (${counts.allActive})` },
              { id: 'MISSING_HPP', label: `HPP = 0 Saja (${counts.missing})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={scope === f.id}
              onClick={() => setScope(f.id)}
              className={`min-h-8 rounded-full px-3.5 py-1 text-xs font-semibold transition ${
                scope === f.id
                  ? 'bg-[var(--ink-primary)] text-white'
                  : 'border border-[var(--border-subtle)] bg-white text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter kategori rekap HPP"
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
            className="min-h-9 rounded-full border border-[var(--border-subtle)] bg-white px-3.5 py-1 text-xs font-semibold text-[var(--ink-primary)]"
          >
            <option value="ALL">Semua Kategori</option>
            {payload.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <div role="search" className="w-full sm:w-64">
            <label htmlFor={searchId} className="visually-hidden">
              Cari kode atau nama barang
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]"
                aria-hidden="true"
              />
              <input
                id={searchId}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="Cari kode atau nama barang..."
                className="min-h-9 w-full rounded-full border border-[var(--border-subtle)] bg-white py-1.5 pr-3 pl-8 text-xs text-[var(--ink-primary)]"
              />
            </div>
          </div>
        </div>
      </div>

      <div role="region" aria-labelledby={tableCaptionId} tabIndex={0} className="table-wrapper">
        <table className="pricelist-table adaptive-mobile tabular-nums">
          <caption id={tableCaptionId} className="visually-hidden">
            Daftar Kode Barang, Nama Barang, dan HPP Beli murni yang digunakan di pricelist
          </caption>
          <thead>
            <tr>
              <th scope="col" className="w-12 text-center">
                No
              </th>
              <th scope="col" className="text-left">
                Kode Barang
              </th>
              <th scope="col" className="text-left">
                Nama Barang
              </th>
              <th scope="col" className="text-left">
                Kategori
              </th>
              <th scope="col" className="text-left">
                Sumber HPP
              </th>
              <th scope="col">HPP Beli</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-12 text-center text-xs text-[var(--ink-muted)]">
                  Tidak ada barang yang cocok dengan filter ini.
                </td>
              </tr>
            ) : (
              rows.map((p, idx) => {
                const srcLabel = formatHppSourceLabel(p.hpp_source) ?? '-';
                const hpp = p.hpp_beli ?? 0;
                return (
                  <tr key={p.id}>
                    <td data-label="No" className="text-center text-xs text-[var(--ink-muted)]">
                      {idx + 1}
                    </td>
                    <td data-label="Kode Barang" className="text-left">
                      <span className="font-mono-code text-xs font-semibold text-[var(--ink-primary)]">
                        {p.kode_barang}
                      </span>
                    </td>
                    <th scope="row" className="text-left">
                      <span className="text-sm font-bold text-[var(--ink-primary)]">
                        {p.nama_produk}
                      </span>
                    </th>
                    <td data-label="Kategori" className="text-left text-xs font-semibold text-[var(--ink-secondary)]">
                      {p.category_name}
                    </td>
                    <td data-label="Sumber HPP" className="text-left text-xs text-[var(--ink-muted)]">
                      {srcLabel}
                    </td>
                    <td data-label="HPP Beli" className="font-bold text-[var(--brand-700)]">
                      {hpp > 0 ? formatUnitCost(hpp) : formatNumber(0)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
