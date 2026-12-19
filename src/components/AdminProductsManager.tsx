import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  FolderTree,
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
  fillEmptyHppFromNilaiSatuan,
  saveAccurateMapping,
  syncAccurateCategories,
} from '../services/pricelistService';
import { ceilRupiah, formatNumber, formatUnitCost } from '../utils/pricing';
import { ProductEditModal } from './ProductEditModal';
import { ConfirmDialog } from './ConfirmDialog';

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
  const [fillConfirmOpen, setFillConfirmOpen] = useState(false);
  const [selectedFillIds, setSelectedFillIds] = useState<string[]>([]);

  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [newAccCatName, setNewAccCatName] = useState('');

  const mappingDialogRef = useRef<HTMLDialogElement>(null);

  const searchInputId = useId();
  const newAccCatId = useId();
  const tableCaptionId = useId();

  useEffect(() => {
    if (preselectedProduct) {
      openEditProduct(preselectedProduct);
      onClearPreselected();
    }
  }, [preselectedProduct, onClearPreselected]);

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

  const fillableFromNilaiSatuan = useMemo(
    () =>
      payload.products
        .filter(
          (p) =>
            p.is_active &&
            (p.hpp_beli ?? 0) <= 0 &&
            ceilRupiah(p.nilai_satuan_accurate ?? 0) > 0
        )
        .sort((a, b) => a.nama_produk.localeCompare(b.nama_produk)),
    [payload.products]
  );

  const selectedFillSet = useMemo(() => new Set(selectedFillIds), [selectedFillIds]);

  function openFillFromNilaiSatuan() {
    setModalError(null);
    setSelectedFillIds(fillableFromNilaiSatuan.map((p) => p.id));
    setFillConfirmOpen(true);
  }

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
    setProductModalMode('create');
  }

  function openEditProduct(p: PricelistProduct) {
    setEditingProduct(p);
    setProductModalMode('edit');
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
          {fillableFromNilaiSatuan.length > 0 && (
            <button
              type="button"
              onClick={openFillFromNilaiSatuan}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-emerald-300 bg-[var(--brand-50)] px-3.5 py-1.5 text-xs font-bold text-[var(--brand-700)] transition hover:bg-emerald-100"
            >
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              Isi HPP dari Nilai Satuan ({fillableFromNilaiSatuan.length})
            </button>
          )}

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
      <ProductEditModal
        open={productModalMode !== null}
        mode={productModalMode ?? 'create'}
        product={editingProduct}
        categories={payload.categories}
        onClose={() => {
          setProductModalMode(null);
          setEditingProduct(null);
        }}
        onSaved={onSaved}
      />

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

      <ConfirmDialog
        open={fillConfirmOpen}
        size="lg"
        title={`Isi HPP Kosong dari Nilai Satuan (${selectedFillIds.length} Produk)?`}
        description="Hanya produk aktif dengan HPP Beli Rp 0 dan Nilai Satuan > 0 yang akan diisi. Produk yang sudah punya HPP Beli tidak berubah, dan faktur pembelian baru nanti tetap masuk Approval Harga seperti biasa."
        confirmLabel={`Ya, Isi HPP (${selectedFillIds.length} Produk)`}
        tone="primary"
        busy={busy}
        onCancel={() => {
          if (!busy) setFillConfirmOpen(false);
        }}
        onConfirm={() => {
          if (selectedFillIds.length === 0) return;
          void (async () => {
            setBusy(true);
            setModalError(null);
            try {
              const count = await fillEmptyHppFromNilaiSatuan(selectedFillIds);
              setFillConfirmOpen(false);
              await onSaved(`${count} produk ber-HPP kosong berhasil diisi dari Nilai Satuan Accurate.`);
            } catch (err) {
              setModalError(err instanceof Error ? err.message : 'Gagal mengisi HPP dari Nilai Satuan.');
            } finally {
              setBusy(false);
            }
          })();
        }}
      >
        <div className="space-y-2.5">
          {modalError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-[var(--danger-50)] p-2.5 text-xs font-semibold text-[var(--danger-600)]"
            >
              {modalError}
            </div>
          )}
          <div className="flex items-center justify-between text-xs">
            <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-[var(--ink-primary)]">
              <input
                type="checkbox"
                checked={
                  fillableFromNilaiSatuan.length > 0 &&
                  selectedFillIds.length === fillableFromNilaiSatuan.length
                }
                onChange={() => {
                  if (selectedFillIds.length === fillableFromNilaiSatuan.length) {
                    setSelectedFillIds([]);
                  } else {
                    setSelectedFillIds(fillableFromNilaiSatuan.map((p) => p.id));
                  }
                }}
                className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--brand-700)]"
              />
              Pilih Semua ({fillableFromNilaiSatuan.length} Produk)
            </label>
            <span className="text-[11px] text-[var(--ink-muted)]">
              Hapus centang jika ada yang ingin dilewati
            </span>
          </div>

          <div className="max-h-64 divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)]">
            {fillableFromNilaiSatuan.map((p) => {
              const val = ceilRupiah(p.nilai_satuan_accurate ?? 0);
              const checked = selectedFillSet.has(p.id);
              return (
                <label
                  key={p.id}
                  className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-white/80"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedFillIds((prev) =>
                          prev.includes(p.id)
                            ? prev.filter((id) => id !== p.id)
                            : [...prev, p.id]
                        )
                      }
                      className="h-4 w-4 shrink-0 rounded border-[var(--border-strong)] accent-[var(--brand-700)]"
                    />
                    <div className="min-w-0">
                      <p className="truncate font-bold text-[var(--ink-primary)]">{p.nama_produk}</p>
                      <p className="font-mono-code text-[11px] text-[var(--ink-muted)]">
                        {p.kode_barang} • {p.category_name}
                      </p>
                    </div>
                  </div>
                  <div className="tabular-nums shrink-0 text-right">
                    <span className="text-[var(--ink-muted)]">Rp 0</span>
                    <span className="mx-1 text-[var(--ink-muted)]">→</span>
                    <strong className="text-[var(--brand-700)]">{formatUnitCost(val)}</strong>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      </ConfirmDialog>
    </section>
  );
}
