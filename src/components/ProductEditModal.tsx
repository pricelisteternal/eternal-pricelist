import { useEffect, useId, useRef, useState } from 'react';
import { Package, X } from 'lucide-react';
import type { Category, PricelistProduct } from '../types/pricing';
import { saveProductDetails } from '../services/pricelistService';
import { ceilRupiah, formatNumber, formatUnitCost } from '../utils/pricing';

export interface ProductApprovalContext {
  hppLama: number;
  nilaiSatuan?: number | null;
  hppBaru: number;
  invoiceNo?: string | null;
  supplierName?: string | null;
}

interface ProductEditModalProps {
  open: boolean;
  mode: 'create' | 'edit';
  product: PricelistProduct | null;
  categories: Category[];
  approvalContext?: ProductApprovalContext | null;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}

/**
 * Shared product create/edit dialog used by Master Produk and Approval Harga
 * so Administrators can establish manual HPP and product attributes from either screen.
 */
export function ProductEditModal({
  open,
  mode,
  product,
  categories,
  approvalContext,
  onClose,
  onSaved,
}: ProductEditModalProps) {
  const [kode, setKode] = useState('');
  const [nama, setNama] = useState('');
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? '');
  const [satuan, setSatuan] = useState('Pcs');
  const [hppBeli, setHppBeli] = useState('0');
  const [penyesuaianPasar, setPenyesuaianPasar] = useState('0');
  const [konversiSatuan, setKonversiSatuan] = useState('1');
  const [ongkirOverride, setOngkirOverride] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const kodeId = useId();
  const namaId = useId();
  const catId = useId();
  const satuanId = useId();
  const hppId = useId();
  const pasarId = useId();
  const konvId = useId();
  const ongkirId = useId();

  useEffect(() => {
    if (!open) return;
    if (mode === 'edit' && product) {
      setKode(product.kode_barang);
      setNama(product.nama_produk);
      setCategoryId(product.category_id || categories[0]?.id || '');
      setSatuan(product.satuan || 'Pcs');
      setHppBeli(String(product.hpp_beli ?? 0));
      setPenyesuaianPasar(String(product.penyesuaian_pasar_rp ?? 0));
      setKonversiSatuan(String(product.konversi_satuan ?? 1));
      setOngkirOverride(
        product.ongkir_override_rp !== null && product.ongkir_override_rp !== undefined
          ? String(product.ongkir_override_rp)
          : ''
      );
      setIsActive(product.is_active);
    } else {
      setKode('');
      setNama('');
      setCategoryId(categories[0]?.id ?? '');
      setSatuan('Pcs');
      setHppBeli('0');
      setPenyesuaianPasar('0');
      setKonversiSatuan('1');
      setOngkirOverride('');
      setIsActive(true);
    }
    setModalError(null);
  }, [open, mode, product, categories]);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    const isCurrentlyOpen = el.open || el.hasAttribute('open');
    if (open && !isCurrentlyOpen) {
      if (typeof el.showModal === 'function') el.showModal();
      else el.setAttribute('open', '');
    } else if (!open && isCurrentlyOpen) {
      if (typeof el.close === 'function') el.close();
      else el.removeAttribute('open');
    }
  }, [open]);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    const handleNativeClose = () => {
      setModalError(null);
      if (open) onClose();
    };
    el.addEventListener('close', handleNativeClose);
    return () => el.removeEventListener('close', handleNativeClose);
  }, [open, onClose]);

  async function handleSubmit(e: React.FormEvent) {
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
        id: mode === 'edit' ? product?.id : undefined,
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
      onClose();
      await onSaved(`Produk "${label}" langsung disimpan & aktif di Master.`);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Gagal menyimpan produk.');
    } finally {
      setBusy(false);
    }
  }

  const selectedCategoryOngkir =
    categories.find((c) => c.id === categoryId)?.default_ongkir_rp ?? 0;
  const previewOngkir =
    ongkirOverride.trim() !== '' && Number.isFinite(Number(ongkirOverride))
      ? Number(ongkirOverride)
      : selectedCategoryOngkir;
  const previewEffectiveHpp = Math.max(
    0,
    (Number(hppBeli) || 0) + (Number(penyesuaianPasar) || 0) + previewOngkir
  );
  const isEditMode = mode === 'edit';
  const nilaiSatuanRounded = approvalContext ? ceilRupiah(approvalContext.nilaiSatuan ?? 0) : 0;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current && !busy) onClose();
      }}
    >
      <form onSubmit={handleSubmit} className="space-y-4 p-6">
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--brand-50)] text-[var(--brand-700)]">
              <Package className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h3 id={titleId} className="text-base font-bold text-[var(--ink-primary)]">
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
            onClick={onClose}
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

        {approvalContext && (
          <div className="rounded-xl border border-emerald-200 bg-[var(--brand-50)]/70 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-[var(--brand-700)]">
                Referensi Antrean Faktur
                {approvalContext.invoiceNo ? ` #${approvalContext.invoiceNo}` : ''}
              </span>
              {approvalContext.supplierName && (
                <span className="text-[11px] text-[var(--ink-secondary)]">
                  {approvalContext.supplierName}
                </span>
              )}
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2 text-[11px]">
              <div className="rounded-lg bg-white px-2.5 py-1.5">
                <p className="text-[var(--ink-muted)]">HPP Lama</p>
                <p className="tabular-nums font-bold text-[var(--ink-primary)]">
                  {formatUnitCost(approvalContext.hppLama)}
                </p>
              </div>
              <div className="rounded-lg bg-white px-2.5 py-1.5">
                <p className="text-[var(--ink-muted)]">Nilai Satuan</p>
                <p className="tabular-nums font-bold text-[var(--ink-primary)]">
                  {nilaiSatuanRounded > 0 ? formatUnitCost(nilaiSatuanRounded) : '—'}
                </p>
              </div>
              <div className="rounded-lg bg-white px-2.5 py-1.5">
                <p className="text-[var(--ink-muted)]">Usulan Faktur</p>
                <div className="flex items-center justify-between gap-1">
                  <p className="tabular-nums font-bold text-[var(--brand-700)]">
                    {formatUnitCost(approvalContext.hppBaru)}
                  </p>
                  {approvalContext.hppBaru > 0 && (
                    <button
                      type="button"
                      onClick={() => setHppBeli(String(approvalContext.hppBaru))}
                      className="rounded bg-[var(--brand-50)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--brand-700)] hover:bg-emerald-100"
                    >
                      Pakai
                    </button>
                  )}
                </div>
              </div>
            </div>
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
              {categories.map((c) => (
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

        <div className="flex items-center justify-between rounded-xl bg-[var(--bg-subtle)] px-3.5 py-2.5 text-xs">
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
            onClick={onClose}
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
  );
}
