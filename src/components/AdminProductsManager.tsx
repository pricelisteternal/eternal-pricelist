import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  FolderTree,
  Package,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type {
  AccurateCategoryMapping,
  PricelistPayload,
  PricelistProduct,
} from '../types/pricing';
import {
  saveAccurateMapping,
  saveProductDetails,
  syncAccurateCategories,
} from '../services/pricelistService';
import { formatNumber } from '../utils/pricing';

interface AdminProductsManagerProps {
  payload: PricelistPayload;
  mappings: AccurateCategoryMapping[];
  preselectedProduct: PricelistProduct | null;
  onClearPreselected: () => void;
  onSaved: (message: string) => Promise<void>;
}

type StatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE' | 'MISSING_HPP';

export function AdminProductsManager({
  payload,
  mappings,
  preselectedProduct,
  onClearPreselected,
  onSaved,
}: AdminProductsManagerProps) {
  const [query, setQuery] = useState('');
  const [catFilter, setCatFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');

  const [productModalMode, setProductModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingProduct, setEditingProduct] = useState<PricelistProduct | null>(null);
  const [mappingModalOpen, setMappingModalOpen] = useState(false);

  const [kode, setKode] = useState('');
  const [nama, setNama] = useState('');
  const [categoryId, setCategoryId] = useState(payload.categories[0]?.id ?? '');
  const [satuan, setSatuan] = useState('Pcs');
  const [hppBeli, setHppBeli] = useState('0');
  const [penyesuaianPasar, setPenyesuaianPasar] = useState('0');
  const [konversiSatuan, setKonversiSatuan] = useState('1');
  const [ongkirOverride, setOngkirOverride] = useState('');
  const [isActive, setIsActive] = useState(true);

  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [newAccCatName, setNewAccCatName] = useState('');

  const productDialogRef = useRef<HTMLDialogElement>(null);
  const mappingDialogRef = useRef<HTMLDialogElement>(null);

  const searchInputId = useId();
  const kodeId = useId();
  const namaId = useId();
  const catId = useId();
  const satuanId = useId();
  const hppId = useId();
  const pasarId = useId();
  const konvId = useId();
  const ongkirId = useId();
  const newAccCatId = useId();
  const tableCaptionId = useId();

  useEffect(() => {
    if (!categoryId && payload.categories[0]?.id) {
      setCategoryId(payload.categories[0].id);
    }
  }, [payload.categories, categoryId]);

  useEffect(() => {
    if (preselectedProduct) {
      openEditProduct(preselectedProduct);
      onClearPreselected();
    }
  }, [preselectedProduct, onClearPreselected]);

  useEffect(() => {
    const el = productDialogRef.current;
    if (!el) return;
    if (productModalMode !== null && !el.open) {
      if (typeof el.showModal === 'function') el.showModal();
      else el.setAttribute('open', '');
    } else if (productModalMode === null && el.open) {
      if (typeof el.close === 'function') el.close();
      else el.removeAttribute('open');
    }
  }, [productModalMode]);

  useEffect(() => {
    const el = productDialogRef.current;
    if (!el) return;
    const onClose = () => {
      setProductModalMode(null);
      setEditingProduct(null);
      setModalError(null);
    };
    el.addEventListener('close', onClose);
    return () => el.removeEventListener('close', onClose);
  }, []);

  useEffect(() => {
    const el = mappingDialogRef.current;
    if (!el) return;
    if (mappingModalOpen && !el.open) {
      if (typeof el.showModal === 'function') el.showModal();
      else el.setAttribute('open', '');
    } else if (!mappingModalOpen && el.open) {
      if (typeof el.close === 'function') el.close();
      else el.removeAttribute('open');
    }
  }, [mappingModalOpen]);

  useEffect(() => {
    const el = mappingDialogRef.current;
    if (!el) return;
    const onClose = () => {
      setMappingModalOpen(false);
      setModalError(null);
    };
    el.addEventListener('close', onClose);
    return () => el.removeEventListener('close', onClose);
  }, []);

  const counts = useMemo(() => {
    const active = payload.products.filter((p) => p.is_active).length;
    const missingHpp = payload.products.filter((p) => (p.hpp_beli ?? 0) <= 0).length;
    return {
      total: payload.products.length,
      active,
      inactive: payload.products.length - active,
      missingHpp,
    };
  }, [payload.products]);

  const filteredProducts = useMemo(() => {
    const kw = query.trim().toUpperCase().split(/\s+/).filter(Boolean);
    return payload.products.filter((p) => {
      if (catFilter !== 'ALL' && p.category_id !== catFilter) return false;
      if (statusFilter === 'ACTIVE' && !p.is_active) return false;
      if (statusFilter === 'INACTIVE' && p.is_active) return false;
      if (statusFilter === 'MISSING_HPP' && (p.hpp_beli ?? 0) > 0) return false;
      if (kw.length === 0) return true;
      const txt = `${p.kode_barang} ${p.nama_produk} ${p.category_name} ${p.accurate_category_name ?? ''}`.toUpperCase();
      return kw.every((k) => txt.includes(k));
    });
  }, [payload.products, query, catFilter, statusFilter]);

  function openCreateProduct() {
    setEditingProduct(null);
    setKode('');
    setNama('');
    setCategoryId(payload.categories[0]?.id ?? '');
    setSatuan('Pcs');
    setHppBeli('0');
    setPenyesuaianPasar('0');
    setKonversiSatuan('1');
    setOngkirOverride('');
    setIsActive(true);
    setModalError(null);
    setProductModalMode('create');
  }

  function openEditProduct(p: PricelistProduct) {
    setEditingProduct(p);
    setKode(p.kode_barang);
    setNama(p.nama_produk);
    setCategoryId(p.category_id);
    setSatuan(p.satuan || 'Pcs');
    setHppBeli(String(p.hpp_beli ?? 0));
    setPenyesuaianPasar(String(p.penyesuaian_pasar_rp ?? 0));
    setKonversiSatuan(String(p.konversi_satuan ?? 1));
    setOngkirOverride(p.ongkir_override_rp !== null ? String(p.ongkir_override_rp) : '');
    setIsActive(p.is_active);
    setModalError(null);
    setProductModalMode('edit');
  }

  async function handleSaveProduct(e: React.FormEvent) {
    e.preventDefault();
    if (!kode.trim() || !nama.trim() || !categoryId) {
      setModalError('Kode barang, nama produk, dan kategori wajib diisi.');
      return;
    }
    const parsedHpp = Number(hppBeli);
    const parsedPasar = Number(penyesuaianPasar || '0');
    const parsedKonv = Number(konversiSatuan || '1');
    const parsedOngkir = ongkirOverride.trim() === '' ? null : Number(ongkirOverride);

    if (!Number.isFinite(parsedHpp) || parsedHpp < 0) {
      setModalError('HPP Beli harus >= 0.');
      return;
    }
    if (!Number.isFinite(parsedPasar)) {
      setModalError('Penyesuaian pasar tidak valid.');
      return;
    }
    if (!Number.isFinite(parsedKonv) || parsedKonv <= 0) {
      setModalError('Konversi satuan harus lebih dari 0.');
      return;
    }
    if (parsedOngkir !== null && (!Number.isFinite(parsedOngkir) || parsedOngkir < 0)) {
      setModalError('Pengaman harga khusus tidak valid.');
      return;
    }

    setBusy(true);
    setModalError(null);
    try {
      await saveProductDetails({
        id: editingProduct?.id,
        kode_barang: kode.trim(),
        nama_produk: nama.trim(),
        category_id: categoryId,
        satuan: satuan.trim() || 'Pcs',
        hpp_beli: parsedHpp,
        penyesuaian_pasar_rp: parsedPasar,
        konversi_satuan: parsedKonv,
        ongkir_override_rp: parsedOngkir,
        is_active: isActive,
      });
      const label = nama.trim();
      setProductModalMode(null);
      setEditingProduct(null);
      await onSaved(`Produk "${label}" langsung disimpan & aktif di Master.`);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Gagal menyimpan produk.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncCategoriesFromApi() {
    setBusy(true);
    setModalError(null);
    try {
      const res = await syncAccurateCategories();
      await onSaved(`${res.totalCategories} kategori ditarik dari ${res.dbName}.`);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Gagal menarik kategori Accurate.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddManualMapping(e: React.FormEvent) {
    e.preventDefault();
    const clean = newAccCatName.trim();
    if (!clean) return;
    setBusy(true);
    setModalError(null);
    try {
      await saveAccurateMapping({
        accurate_category_name: clean.toUpperCase(),
        accurate_category_id: null,
        target_category_id: payload.categories[0]?.id ?? null,
        action: 'MAP',
      });
      setNewAccCatName('');
      await onSaved(`Kategori Accurate "${clean.toUpperCase()}" ditambahkan ke mapping.`);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Gagal menambah mapping.');
    } finally {
      setBusy(false);
    }
  }

  const selectedCategoryOngkir =
    payload.categories.find((c) => c.id === categoryId)?.default_ongkir_rp ?? 0;
  const previewOngkir =
    ongkirOverride.trim() !== '' && Number.isFinite(Number(ongkirOverride))
      ? Number(ongkirOverride)
      : selectedCategoryOngkir;
  const previewEffectiveHpp = Math.max(
    0,
    (Number(hppBeli) || 0) + (Number(penyesuaianPasar) || 0) + previewOngkir
  );

  const isEditMode = productModalMode === 'edit';

  return (
    <section aria-labelledby="products-heading" className="space-y-4">
      {/* Header Master Produk */}
      <div className="apple-card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              id="products-heading"
              className="text-xl font-bold tracking-[-0.02em] text-[var(--ink-primary)]"
            >
              Master Produk &amp; HPP Manual
            </h2>
            <span className="rounded-full bg-[var(--brand-50)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--brand-700)]">
              {counts.active} Aktif
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--ink-muted)]">
            Klik baris produk untuk mengubah HPP beli manual atau menambahkan Penyesuaian Pasar
            (+Rp). Perubahan oleh Administrator langsung aktif.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setMappingModalOpen(true);
            }}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-white px-3.5 py-1.5 text-xs font-semibold text-[var(--ink-primary)] transition hover:bg-[var(--bg-subtle)]"
          >
            <FolderTree className="h-3.5 w-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
            Mapping Kategori ({mappings.length})
          </button>

          <button
            type="button"
            onClick={openCreateProduct}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[var(--brand-700)] px-4 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-[var(--brand-600)]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Tambah Produk
          </button>
        </div>
      </div>

      {/* Filter & Pencarian */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter status produk">
          {(
            [
              { id: 'ALL', label: `Semua (${counts.total})` },
              { id: 'ACTIVE', label: `Aktif (${counts.active})` },
              { id: 'INACTIVE', label: `Nonaktif (${counts.inactive})` },
              { id: 'MISSING_HPP', label: `HPP = 0 (${counts.missingHpp})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={statusFilter === f.id}
              onClick={() => setStatusFilter(f.id)}
              className={`min-h-8 rounded-full px-3.5 py-1 text-xs font-semibold transition ${
                statusFilter === f.id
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
            aria-label="Filter kategori produk"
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
            <label htmlFor={searchInputId} className="visually-hidden">
              Cari produk
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]"
                aria-hidden="true"
              />
              <input
                id={searchInputId}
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

      {/* Tabel Master Produk */}
      <div role="region" aria-labelledby={tableCaptionId} tabIndex={0} className="table-wrapper">
        <table className="pricelist-table adaptive-mobile tabular-nums">
          <caption id={tableCaptionId} className="visually-hidden">
            Daftar master produk beserta HPP beli, penyesuaian pasar, pengaman harga, dan status aktif
          </caption>
          <thead>
            <tr>
              <th scope="col">Kode &amp; Nama Produk</th>
              <th scope="col" className="text-left">
                Kategori
              </th>
              <th scope="col">HPP Beli</th>
              <th scope="col">Penyesuaian Pasar</th>
              <th scope="col">Pengaman Harga</th>
              <th scope="col">HPP Efektif</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {filteredProducts.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-12 text-center text-xs text-[var(--ink-muted)]">
                  {payload.products.length === 0
                    ? 'Belum ada produk. Klik "+ Tambah Produk" atau tarik lewat menu Import / Sync Accurate.'
                    : 'Tidak ada produk yang cocok dengan filter ini.'}
                </td>
              </tr>
            ) : (
              filteredProducts.map((p) => {
                const pasar = p.penyesuaian_pasar_rp ?? 0;
                return (
                  <tr key={p.id}>
                    <th scope="row">
                      <button
                        type="button"
                        onClick={() => openEditProduct(p)}
                        title="Klik untuk edit produk, HPP manual, atau penyesuaian pasar"
                        className="group flex w-full flex-col items-start gap-0.5 text-left"
                      >
                        <span className="text-sm font-bold text-[var(--ink-primary)] group-hover:text-[var(--brand-700)] group-hover:underline">
                          {p.nama_produk}
                        </span>
                        <span className="font-mono-code text-[11px] font-normal text-[var(--ink-muted)]">
                          {p.kode_barang} • {p.satuan}
                          {p.accurate_item_id ? ' • Accurate' : ''}
                        </span>
                      </button>
                    </th>
                    <td data-label="Kategori" className="text-left text-xs font-semibold">
                      {p.category_name}
                    </td>
                    <td data-label="HPP Beli" className="font-semibold">
                      {formatNumber(p.hpp_beli)}
                    </td>
                    <td
                      data-label="Penyesuaian Pasar"
                      className={`font-semibold ${
                        pasar > 0
                          ? 'text-amber-700'
                          : pasar < 0
                            ? 'text-sky-700'
                            : 'text-[var(--ink-muted)]'
                      }`}
                    >
                      {pasar > 0 ? `+${formatNumber(pasar)}` : pasar < 0 ? formatNumber(pasar) : '0'}
                    </td>
                    <td data-label="Pengaman Harga" className="text-[var(--ink-secondary)]">
                      +{formatNumber(p.ongkir_efektif_rp)}
                    </td>
                    <td data-label="HPP Efektif" className="font-bold text-[var(--danger-600)]">
                      {formatNumber(p.hpp_efektif)}
                    </td>
                    <td data-label="Status">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                          p.is_active
                            ? 'bg-[var(--brand-50)] text-[var(--brand-700)]'
                            : 'bg-[var(--danger-50)] text-[var(--danger-600)]'
                        }`}
                      >
                        {p.is_active ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Modal Tambah / Edit Produk (Langsung Aktif Khusus Administrator) */}
      <dialog
        ref={productDialogRef}
        aria-labelledby="product-modal-title"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClick={(e) => {
          if (e.target === productDialogRef.current && !busy) setProductModalMode(null);
        }}
      >
        <form onSubmit={handleSaveProduct} className="space-y-4 p-6">
          <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--brand-50)] text-[var(--brand-700)]">
                <Package className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h3 id="product-modal-title" className="text-base font-bold text-[var(--ink-primary)]">
                  {isEditMode ? 'Edit Produk & HPP Manual' : 'Tambah Produk Baru'}
                </h3>
                <p className="text-xs text-[var(--ink-muted)]">
                  Perubahan oleh Administrator langsung memperbarui Master &amp; Pricelist.
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="Tutup modal produk"
              disabled={busy}
              onClick={() => setProductModalMode(null)}
              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {modalError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-[var(--danger-50)] p-3 text-xs font-semibold text-[var(--danger-600)]"
            >
              {modalError}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={kodeId} className="mb-1 block text-xs font-semibold">
                Kode Barang <span aria-hidden="true">*</span>
              </label>
              <input
                id={kodeId}
                type="text"
                required
                value={kode}
                onChange={(e) => setKode(e.target.value)}
                placeholder="100272"
                className="min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] px-3 py-2 text-sm focus:bg-white"
              />
            </div>

            <div>
              <label htmlFor={catId} className="mb-1 block text-xs font-semibold">
                Kategori Web <span aria-hidden="true">*</span>
              </label>
              <select
                id={catId}
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-white px-3 py-2 text-sm"
              >
                {payload.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor={namaId} className="mb-1 block text-xs font-semibold">
              Nama Produk <span aria-hidden="true">*</span>
            </label>
            <input
              id={namaId}
              type="text"
              required
              value={nama}
              onChange={(e) => setNama(e.target.value)}
              placeholder="Cup 12 oz Datar 8 gr"
              className="min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] px-3 py-2 text-sm focus:bg-white"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={hppId} className="mb-1 block text-xs font-semibold">
                HPP Beli Manual / Modal (Rp)
              </label>
              <input
                id={hppId}
                type="number"
                min={0}
                step="any"
                value={hppBeli}
                onChange={(e) => setHppBeli(e.target.value)}
                className="tabular-nums min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] px-3 py-2 text-right text-sm font-bold focus:bg-white"
              />
            </div>

            <div>
              <label htmlFor={pasarId} className="mb-1 block text-xs font-semibold text-amber-800">
                Penyesuaian Pasar (+/- Rp)
              </label>
              <input
                id={pasarId}
                type="number"
                step="any"
                value={penyesuaianPasar}
                onChange={(e) => setPenyesuaianPasar(e.target.value)}
                placeholder="0"
                className="tabular-nums min-h-10 w-full rounded-xl border border-amber-300 bg-amber-50/40 px-3 py-2 text-right text-sm font-bold focus:bg-white"
              />
            </div>
          </div>

          <div className="rounded-xl bg-[var(--bg-subtle)] px-3.5 py-2.5 text-xs flex items-center justify-between">
            <span className="text-[var(--ink-muted)]">
              Preview HPP Efektif (+ Pengaman Harga {formatNumber(previewOngkir)}):
            </span>
            <strong className="tabular-nums text-sm text-[var(--danger-600)]">
              Rp {formatNumber(previewEffectiveHpp)}
            </strong>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor={satuanId} className="mb-1 block text-xs font-semibold">
                Satuan Jual
              </label>
              <input
                id={satuanId}
                type="text"
                value={satuan}
                onChange={(e) => setSatuan(e.target.value)}
                className="min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] px-3 py-2 text-sm focus:bg-white"
              />
            </div>

            <div>
              <label htmlFor={konvId} className="mb-1 block text-xs font-semibold">
                Isi Beli (Pcs)
              </label>
              <input
                id={konvId}
                type="number"
                min={0.01}
                step="any"
                value={konversiSatuan}
                onChange={(e) => setKonversiSatuan(e.target.value)}
                title="Default 1 karena 98% pembelian sudah in Pcs"
                className="tabular-nums min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] px-3 py-2 text-right text-sm focus:bg-white"
              />
            </div>

            <div>
              <label htmlFor={ongkirId} className="mb-1 block text-xs font-semibold">
                Pengaman Harga Khusus
              </label>
              <input
                id={ongkirId}
                type="number"
                min={0}
                step="any"
                value={ongkirOverride}
                onChange={(e) => setOngkirOverride(e.target.value)}
                placeholder={`Default ${selectedCategoryOngkir}`}
                className="tabular-nums min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] px-3 py-2 text-right text-sm focus:bg-white"
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] px-3.5 py-2.5">
            <div>
              <p className="text-xs font-bold text-[var(--ink-primary)]">Status Produk</p>
              <p className="text-[11px] text-[var(--ink-muted)]">
                Hanya produk aktif yang muncul di Sales &amp; CRM.
              </p>
            </div>
            <div className="flex gap-1 rounded-xl bg-[var(--bg-subtle)] p-1">
              <button
                type="button"
                aria-pressed={isActive}
                onClick={() => setIsActive(true)}
                className={`rounded-lg px-3 py-1 text-xs font-semibold ${
                  isActive ? 'bg-white text-[var(--brand-700)] shadow-xs' : 'text-[var(--ink-muted)]'
                }`}
              >
                Aktif
              </button>
              <button
                type="button"
                aria-pressed={!isActive}
                onClick={() => setIsActive(false)}
                className={`rounded-lg px-3 py-1 text-xs font-semibold ${
                  !isActive ? 'bg-white text-[var(--danger-600)] shadow-xs' : 'text-[var(--ink-muted)]'
                }`}
              >
                Nonaktif
              </button>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-4">
            <button
              type="button"
              disabled={busy}
              onClick={() => setProductModalMode(null)}
              className="min-h-10 rounded-xl border border-[var(--border-strong)] bg-white px-4 py-2 text-xs font-semibold"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-10 rounded-xl bg-[var(--brand-700)] px-5 py-2 text-xs font-bold text-white hover:bg-[var(--brand-600)] disabled:opacity-50"
            >
              {busy ? 'Menyimpan...' : isEditMode ? 'Simpan Perubahan' : 'Simpan Produk'}
            </button>
          </div>
        </form>
      </dialog>

      {/* Modal Mapping Kategori Accurate */}
      <dialog
        ref={mappingDialogRef}
        aria-labelledby="mapping-modal-title"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClick={(e) => {
          if (e.target === mappingDialogRef.current && !busy) setMappingModalOpen(false);
        }}
      >
        <div className="space-y-4 p-6">
          <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--brand-700)]">
                <FolderTree className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h3 id="mapping-modal-title" className="text-base font-bold text-[var(--ink-primary)]">
                  Mapping Kategori Accurate
                </h3>
                <p className="text-xs text-[var(--ink-muted)]">
                  Pilih kategori Accurate mana yang masuk ke pricelist &amp; mana yang diabaikan.
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="Tutup mapping kategori"
              disabled={busy}
              onClick={() => setMappingModalOpen(false)}
              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {modalError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-[var(--danger-50)] p-3 text-xs font-semibold text-[var(--danger-600)]"
            >
              {modalError}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSyncCategoriesFromApi()}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[var(--brand-700)] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[var(--brand-600)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
              Tarik Kategori dari API Accurate
            </button>
          </div>

          <form onSubmit={handleAddManualMapping} className="flex gap-2">
            <label htmlFor={newAccCatId} className="visually-hidden">
              Tambah nama kategori Accurate manual
            </label>
            <input
              id={newAccCatId}
              type="text"
              value={newAccCatName}
              onChange={(e) => setNewAccCatName(e.target.value)}
              placeholder="Tambah manual nama kategori Accurate..."
              className="min-h-9 flex-1 rounded-xl border border-[var(--border-strong)] px-3 py-1.5 text-xs"
            />
            <button
              type="submit"
              disabled={busy || !newAccCatName.trim()}
              className="min-h-9 rounded-xl border border-[var(--border-strong)] bg-white px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-subtle)] disabled:opacity-40"
            >
              Tambah
            </button>
          </form>

          <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
            {mappings.length === 0 ? (
              <p className="py-6 text-center text-xs text-[var(--ink-muted)]">
                Belum ada daftar kategori Accurate. Tarik dari API Accurate atau tambah manual.
              </p>
            ) : (
              mappings.map((m) => (
                <div
                  key={m.accurate_category_name}
                  className="flex flex-col gap-2 rounded-xl border border-[var(--border-subtle)] p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-[var(--ink-primary)]">
                      {m.accurate_category_name}
                    </p>
                    <p className="text-[11px] text-[var(--ink-muted)]">
                      {m.action === 'SKIP' ? 'Diabaikan saat sync' : 'Dipetakan ke kategori web'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <select
                      aria-label={`Aksi ${m.accurate_category_name}`}
                      value={m.action === 'SKIP' ? '__SKIP__' : m.target_category_id ?? ''}
                      disabled={busy}
                      onChange={(e) => {
                        const val = e.target.value;
                        void (async () => {
                          setBusy(true);
                          setModalError(null);
                          try {
                            await saveAccurateMapping({
                              ...m,
                              action: val === '__SKIP__' ? 'SKIP' : 'MAP',
                              target_category_id: val === '__SKIP__' ? null : val || null,
                            });
                            await onSaved(`Mapping "${m.accurate_category_name}" diperbarui.`);
                          } catch (err) {
                            setModalError(err instanceof Error ? err.message : 'Gagal menyimpan mapping.');
                          } finally {
                            setBusy(false);
                          }
                        })();
                      }}
                      className="min-h-8 rounded-lg border border-[var(--border-strong)] bg-white px-2.5 py-1 text-xs font-semibold"
                    >
                      <option value="__SKIP__">— Abaikan (Skip) —</option>
                      {payload.categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          Masuk ke: {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </dialog>
    </section>
  );
}
