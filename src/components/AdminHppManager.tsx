import { useEffect, useId, useMemo, useState } from 'react';
import {
  CheckCircle2,
  CloudDownload,
  Download,
  FileSpreadsheet,
  HelpCircle,
  Lock,
  Plus,
  Search,
  Upload,
} from 'lucide-react';
import type {
  AccurateSecretStatus,
  AccurateSyncPreview,
  AccurateWebhookLog,
  ParsedPurchaseCandidate,
  PricelistPayload,
  PricelistProduct,
} from '../types/pricing';
import {
  applyAccurateSync,
  fetchAccurateStatus,
  fetchAccurateWebhookLogs,
  previewAccurateSync,
  saveProductDetails,
  submitHppChangeRequests,
  upsertMasterProducts,
} from '../services/pricelistService';
import { formatNumber, formatRupiah, formatUnitCost, parseAccuratePurchaseRows } from '../utils/pricing';

interface AdminHppManagerProps {
  payload: PricelistPayload;
  preselectedProduct: PricelistProduct | null;
  onClearPreselected: () => void;
  onSubmitted: (message: string) => Promise<void>;
}

type ImportMode = 'MASTER_ITEM' | 'PURCHASE_INVOICE';

export function AdminHppManager({
  payload,
  preselectedProduct,
  onClearPreselected,
  onSubmitted,
}: AdminHppManagerProps) {
  // Single product HPP change proposal
  const [searchTerm, setSearchTerm] = useState('');
  const [editingProduct, setEditingProduct] = useState<PricelistProduct | null>(null);
  const [hppBaruInput, setHppBaruInput] = useState('');
  const [invoiceNoInput, setInvoiceNoInput] = useState('');
  const [supplierInput, setSupplierInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [ongkirOverrideInput, setOngkirOverrideInput] = useState('');

  // New product form
  const [showNewForm, setShowNewForm] = useState(false);
  const [newKode, setNewKode] = useState('');
  const [newNama, setNewNama] = useState('');
  const [newCategoryId, setNewCategoryId] = useState(payload.categories[0]?.id ?? '');
  const [newSatuan, setNewSatuan] = useState('Pcs');
  const [newHpp, setNewHpp] = useState('');

  // Excel import state
  const [importMode, setImportMode] = useState<ImportMode>('MASTER_ITEM');
  const [fallbackCategoryId, setFallbackCategoryId] = useState(payload.categories[0]?.id ?? '');
  const [rowCategoryOverrides, setRowCategoryOverrides] = useState<Record<number, string>>({});
  const [candidates, setCandidates] = useState<ParsedPurchaseCandidate[]>([]);
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [fileName, setFileName] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Accurate Online API sync state (secrets stored strictly in Supabase Edge Secrets)
  const [accStatus, setAccStatus] = useState<AccurateSecretStatus | null>(null);
  const [accSource, setAccSource] = useState<'HIGHEST' | 'INVOICE' | 'AVG_COST'>('HIGHEST');
  const [accCutoffDate, setAccCutoffDate] = useState('2026-09-01');
  const [accPreview, setAccPreview] = useState<AccurateSyncPreview | null>(null);
  const [webhookLogs, setWebhookLogs] = useState<AccurateWebhookLog[]>([]);
  const [showApiGuide, setShowApiGuide] = useState(false);
  const [accBusy, setAccBusy] = useState(false);

  useEffect(() => {
    void fetchAccurateStatus().then(setAccStatus);
    void fetchAccurateWebhookLogs(8).then(setWebhookLogs);
  }, []);

  const searchId = useId();
  const hppInputId = useId();
  const ongkirInputId = useId();
  const invoiceInputId = useId();
  const supplierInputId = useId();
  const notesInputId = useId();
  const fileInputId = useId();
  const fallbackCatId = useId();

  useEffect(() => {
    if (preselectedProduct) {
      selectForEdit(preselectedProduct);
      onClearPreselected();
    }
  }, [preselectedProduct, onClearPreselected]);

  useEffect(() => {
    const firstCat = payload.categories[0]?.id ?? '';
    if (!newCategoryId && firstCat) setNewCategoryId(firstCat);
    if (!fallbackCategoryId && firstCat) setFallbackCategoryId(firstCat);
  }, [payload.categories, newCategoryId, fallbackCategoryId]);

  const categoryByName = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of payload.categories) {
      m.set(c.name.trim().toUpperCase(), c.id);
    }
    return m;
  }, [payload.categories]);

  const filteredProducts = useMemo(() => {
    const kw = searchTerm.trim().toUpperCase().split(/\s+/).filter(Boolean);
    if (kw.length === 0) return payload.products.slice(0, 30);
    return payload.products
      .filter((p) => {
        const txt = `${p.kode_barang} ${p.nama_produk} ${p.category_name}`.toUpperCase();
        return kw.every((k) => txt.includes(k));
      })
      .slice(0, 50);
  }, [payload.products, searchTerm]);

  function selectForEdit(p: PricelistProduct) {
    setEditingProduct(p);
    setHppBaruInput(String(p.hpp_beli ?? 0));
    setOngkirOverrideInput(p.ongkir_override_rp !== null ? String(p.ongkir_override_rp) : '');
    setInvoiceNoInput('');
    setSupplierInput('');
    setNotesInput('');
    setErrorMsg(null);
  }

  async function handleProposeSingle(e: React.FormEvent) {
    e.preventDefault();
    if (!editingProduct) return;

    const hppBaru = Number(hppBaruInput);
    if (!Number.isFinite(hppBaru) || hppBaru < 0) {
      setErrorMsg('Nominal HPP baru tidak valid.');
      return;
    }

    const ongkirOverride =
      ongkirOverrideInput.trim() === '' ? null : Number(ongkirOverrideInput);
    if (ongkirOverride !== null && (!Number.isFinite(ongkirOverride) || ongkirOverride < 0)) {
      setErrorMsg('Pengaman harga khusus tidak valid.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    try {
      const hasOngkirChange = ongkirOverride !== editingProduct.ongkir_override_rp;
      if (hasOngkirChange) {
        await saveProductDetails({
          id: editingProduct.id,
          kode_barang: editingProduct.kode_barang,
          nama_produk: editingProduct.nama_produk,
          category_id: editingProduct.category_id,
          satuan: editingProduct.satuan,
          ongkir_override_rp: ongkirOverride,
          is_active: editingProduct.is_active,
        });
      }

      const hppLama = editingProduct.hpp_beli ?? 0;
      if (hppBaru !== hppLama) {
        await submitHppChangeRequests([
          {
            product_id: editingProduct.id,
            source: 'MANUAL',
            hpp_lama: hppLama,
            hpp_baru: hppBaru,
            invoice_no: invoiceNoInput.trim() || null,
            supplier_name: supplierInput.trim() || null,
            notes: notesInput.trim() || null,
          },
        ]);
        setEditingProduct(null);
        await onSubmitted(
          `Usulan perubahan HPP ${editingProduct.nama_produk} masuk ke antrean Approval Administrator.`
        );
      } else if (hasOngkirChange) {
        setEditingProduct(null);
        await onSubmitted(`Pengaman harga khusus ${editingProduct.nama_produk} diperbarui.`);
      } else {
        setErrorMsg('Tidak ada perubahan HPP atau pengaman harga.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan pengajuan.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateProduct(e: React.FormEvent) {
    e.preventDefault();
    if (!newKode.trim() || !newNama.trim() || !newCategoryId) {
      setErrorMsg('Kode barang, nama produk, dan kategori wajib diisi.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    try {
      await saveProductDetails({
        kode_barang: newKode.trim(),
        nama_produk: newNama.trim(),
        category_id: newCategoryId,
        satuan: newSatuan.trim() || 'Pcs',
        hpp_beli: Math.max(0, Number(newHpp) || 0),
        ongkir_override_rp: null,
        is_active: true,
      });
      setShowNewForm(false);
      setNewKode('');
      setNewNama('');
      setNewHpp('');
      await onSubmitted('Produk baru berhasil ditambahkan ke master.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambah produk.');
    } finally {
      setBusy(false);
    }
  }

  async function handleExcelUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setFileName(file.name);

    try {
      const XLSX = await import('xlsx');
      const buf = await file.arrayBuffer();
      const workbook = XLSX.read(buf, { type: 'array' });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
      const parsed = parseAccuratePurchaseRows(rawRows, payload.products, {
        allowZeroHpp: importMode === 'MASTER_ITEM',
      });
      setCandidates(parsed);

      const nextOverrides: Record<number, string> = {};
      const nextSelected = new Set<number>();

      for (const c of parsed) {
        const matchedCatId = c.category_name
          ? categoryByName.get(c.category_name.toUpperCase())
          : undefined;
        if (matchedCatId) {
          nextOverrides[c.rowIndex] = matchedCatId;
        } else if (c.matchedProduct) {
          nextOverrides[c.rowIndex] = c.matchedProduct.category_id;
        }

        if (importMode === 'MASTER_ITEM') {
          if (c.kode_barang && c.nama_produk) nextSelected.add(c.rowIndex);
        } else if (c.matchedProduct && c.hpp_baru !== (c.matchedProduct.hpp_beli ?? 0)) {
          nextSelected.add(c.rowIndex);
        }
      }
      setRowCategoryOverrides(nextOverrides);
      setSelectedRows(nextSelected);
    } catch {
      setErrorMsg('Gagal membaca file Excel/CSV. Pastikan format kolom valid.');
      setCandidates([]);
    }
  }

  async function downloadTemplate() {
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.json_to_sheet([
      {
        KODE_BARANG: '100272',
        NAMA_PRODUK: '10 oz Oval 8 gr BSM',
        KATEGORI: 'CUP',
        SATUAN: 'Pcs',
        HARGA_BELI: 295,
        NO_FAKTUR: 'FP-2026-001',
        TGL_FAKTUR: '2026-12-06',
        SUPPLIER: 'PT Contoh Supplier',
      },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Accurate_Import');
    XLSX.writeFile(wb, 'Template_Import_Accurate_Eternal.xlsx');
  }

  async function handleSubmitExcelBatch() {
    setBusy(true);
    setErrorMsg(null);
    try {
      if (importMode === 'MASTER_ITEM') {
        const chosen = candidates.filter(
          (c) => selectedRows.has(c.rowIndex) && c.kode_barang.trim() && c.nama_produk.trim()
        );
        if (chosen.length === 0) {
          setErrorMsg('Pilih minimal 1 baris produk yang memiliki Kode Barang & Nama Produk.');
          setBusy(false);
          return;
        }

        const count = await upsertMasterProducts(
          chosen.map((c) => ({
            kode_barang: c.kode_barang,
            nama_produk: c.nama_produk,
            category_id: rowCategoryOverrides[c.rowIndex] || fallbackCategoryId,
            satuan: c.satuan || 'Pcs',
            hpp_beli: c.hpp_baru,
          }))
        );
        setCandidates([]);
        setSelectedRows(new Set());
        setFileName(null);
        await onSubmitted(`${count} produk dari Accurate berhasil disimpan ke Master Produk.`);
        return;
      }

      const chosen = candidates.filter((c) => selectedRows.has(c.rowIndex) && c.matchedProduct);
      if (chosen.length === 0) {
        setErrorMsg('Pilih minimal 1 baris produk yang cocok untuk diajukan.');
        setBusy(false);
        return;
      }

      const count = await submitHppChangeRequests(
        chosen.map((c) => ({
          product_id: c.matchedProduct!.id,
          source: 'EXCEL_IMPORT',
          hpp_lama: c.matchedProduct!.hpp_beli ?? 0,
          hpp_baru: c.hpp_baru,
          invoice_no: c.invoice_no,
          invoice_date: c.invoice_date,
          supplier_name: c.supplier_name,
          notes: fileName ? `Import: ${fileName}` : 'Import Excel Accurate',
        }))
      );
      setCandidates([]);
      setSelectedRows(new Set());
      setFileName(null);
      await onSubmitted(
        `${count} usulan perubahan HPP dari Excel masuk ke Antrean Approval Administrator.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memproses import Excel.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewAccurateApi() {
    setAccBusy(true);
    setErrorMsg(null);
    try {
      const preview = await previewAccurateSync({
        hppSource: accSource,
        cutoffDate: accCutoffDate || '2025-01-01',
      });
      setAccPreview(preview);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menarik preview dari API Accurate.');
    } finally {
      setAccBusy(false);
    }
  }

  async function handleApplyAccurateApi() {
    if (!accPreview) return;
    setAccBusy(true);
    setErrorMsg(null);
    try {
      const res = await applyAccurateSync({
        newProducts: accPreview.newProducts,
        hppChanges: accPreview.hppChanges,
        deactivatedIds: accPreview.deactivatedItems.map((d) => d.id),
      });
      setAccPreview(null);
      await onSubmitted(
        `Sync Accurate selesai: ${res.insertedProducts} produk baru, ${res.queuedApprovals} usulan HPP masuk Approval, ${res.deactivatedCount} produk dinonaktifkan.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menerapkan hasil sync Accurate.');
    } finally {
      setAccBusy(false);
    }
  }

  return (
    <section aria-labelledby="hpp-manager-heading" className="space-y-5">
      <div className="apple-card flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="hpp-manager-heading" className="text-xl font-bold tracking-[-0.02em] text-[var(--ink-primary)]">
            Import &amp; Sync Accurate Online
          </h2>
          <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
            Tarik otomatis barang aktif &amp; HPP dari API Accurate Online (kredensial aman di
            Supabase Secrets) atau import via Excel Accurate.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowApiGuide((prev) => !prev)}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-white px-4 py-2 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
          >
            <HelpCircle className="h-4 w-4 text-[var(--brand-700)]" aria-hidden="true" />
            Panduan API Accurate
          </button>

          <button
            type="button"
            onClick={() => setShowNewForm((prev) => !prev)}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--brand-700)] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[var(--brand-600)]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Tambah Produk
          </button>
        </div>
      </div>

      {/* Panduan Keamanan & Sambung API Accurate */}
      {showApiGuide && (
        <div className="apple-card space-y-2 border-emerald-200 bg-emerald-50/40 p-5 text-xs text-[var(--ink-primary)]">
          <div className="flex items-center gap-2 font-bold text-[var(--brand-700)]">
            <Lock className="h-4 w-4" aria-hidden="true" />
            Cara Aman Menghubungkan API Accurate (Tanpa Publish ke GitHub)
          </div>
          <ol className="list-decimal space-y-1 pl-5 text-[var(--ink-secondary)]">
            <li>
              Buka <strong>account.accurate.id</strong> → menu <strong>Area Developer → Aplikasi Saya → Tambah Aplikasi Baru</strong> (misal nama: <code>Eternal Pricelist</code>), pilih metode <strong>API Token</strong>, centang scope baca saja: <code>item_view</code>, <code>item_category_view</code>, dan <code>purchase_invoice_view</code>, lalu catat <strong>Signature Secret</strong>.
            </li>
            <li>
              Di Accurate Online database Anda, buka <strong>Accurate Store → Aplikasi Saya → + Install Aplikasi</strong>, pasang aplikasi <code>Eternal Pricelist</code>, lalu pindah ke tab <strong>API Token → Buat API Token</strong> untuk mendapat <strong>API Token</strong>.
            </li>
            <li>
              Simpan hanya di <strong>Supabase Dashboard → Edge Functions → Secrets</strong> (<code>ACCURATE_API_TOKEN</code> dan <code>ACCURATE_SIGNATURE_SECRET</code>) — tidak pernah masuk ke GitHub atau browser.
            </li>
            <li>
              Pastikan kategori Accurate sudah dipetakan di menu <strong>Master Produk → Mapping Kategori</strong> agar barang non-jual (aset/biaya) terfilter otomatis.
            </li>
            <li>
              Untuk <strong>Auto-Sync Real-Time</strong>: aktifkan tab <strong>Webhook</strong> di <strong>account.accurate.id → Aplikasi Saya</strong>, isi Target URL <code>accurate-webhook</code> beserta parameter <code>?secret=...</code> dari Supabase Secrets, dan centang <strong>Barang</strong> + <strong>Faktur Pembelian</strong>. Semua perubahan otomatis masuk ke <strong>Approval Harga</strong> tanpa auto-ACC.
            </li>
          </ol>
        </div>
      )}

      {/* Riwayat Auto-Sync Webhook & Jadwal Cadangan Harian */}
      <div className="apple-card space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[var(--ink-primary)]">
              Auto-Sync Real-Time (Webhook Accurate + Jadwal Harian)
            </h3>
            <p className="text-xs text-[var(--ink-muted)]">
              Faktur pembelian baru atau yang diedit di Accurate otomatis masuk ke{' '}
              <strong>Approval Harga</strong> untuk diputuskan Administrator.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void fetchAccurateWebhookLogs(8).then(setWebhookLogs)}
            className="rounded-xl border border-[var(--border-subtle)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            Muat Log Terbaru
          </button>
        </div>

        {webhookLogs.length === 0 ? (
          <p className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] px-3.5 py-2.5 text-xs text-[var(--ink-muted)]">
            Belum ada riwayat webhook atau jadwal harian masuk. Setelah Target URL Webhook dipasang di portal Developer Accurate, setiap faktur/barang baru atau diedit otomatis tercatat di sini.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-white">
            {webhookLogs.map((log) => (
              <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        log.status === 'ERROR'
                          ? 'bg-[var(--danger-50)] text-[var(--danger-600)]'
                          : log.trigger_source === 'CRON'
                            ? 'bg-blue-50 text-blue-700'
                            : 'bg-[var(--brand-50)] text-[var(--brand-700)]'
                      }`}
                    >
                      {log.trigger_source}
                    </span>
                    <span className="font-semibold text-[var(--ink-primary)]">{log.event_type}</span>
                    {log.reference_no && (
                      <span className="font-mono-code text-[11px] text-[var(--ink-muted)]">
                        #{log.reference_no}
                      </span>
                    )}
                  </div>
                  {log.summary && <p className="mt-0.5 text-[var(--ink-secondary)]">{log.summary}</p>}
                </div>
                <span className="shrink-0 text-[11px] text-[var(--ink-muted)]">
                  {new Date(log.created_at).toLocaleString('id-ID')}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Panel Sync API Accurate Online */}
      <div className="apple-card space-y-4 p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--brand-50)] text-[var(--brand-700)]">
              <CloudDownload className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[var(--ink-primary)]">
                Sync API Accurate Online (Barang Aktif Saja)
              </h3>
              <p className="text-xs text-[var(--ink-muted)]">
                {accStatus?.ready ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-[var(--brand-700)]">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Kredensial Supabase Secrets siap digunakan
                  </span>
                ) : (
                  <span>
                    Menunggu kredensial di Supabase Secrets ({accStatus?.missing.join(', ') || 'ACCURATE_CLIENT_ID, ACCURATE_CLIENT_SECRET, ACCURATE_REFRESH_TOKEN'})
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label htmlFor="acc-source" className="mb-1 block text-[11px] font-semibold text-[var(--ink-muted)]">
                Sumber HPP (Database 2020+)
              </label>
              <select
                id="acc-source"
                value={accSource}
                onChange={(e) =>
                  setAccSource(e.target.value as 'HIGHEST' | 'INVOICE' | 'AVG_COST')
                }
                className="min-h-9 rounded-xl border border-[var(--border-strong)] bg-white px-3 py-1 text-xs font-semibold"
              >
                <option value="HIGHEST">Tertinggi (Max: Faktur vs avgCost)</option>
                <option value="INVOICE">Faktur Pembelian Terbaru</option>
                <option value="AVG_COST">HPP Rata-Rata (avgCost)</option>
              </select>
            </div>

            {accSource !== 'AVG_COST' && (
              <div>
                <label htmlFor="acc-cutoff" className="mb-1 block text-[11px] font-semibold text-[var(--ink-muted)]">
                  Batas Faktur Mulai
                </label>
                <input
                  id="acc-cutoff"
                  type="date"
                  value={accCutoffDate}
                  onChange={(e) => setAccCutoffDate(e.target.value)}
                  className="min-h-9 rounded-xl border border-[var(--border-strong)] bg-white px-2.5 py-1 text-xs font-semibold"
                />
              </div>
            )}

            <button
              type="button"
              disabled={accBusy || !accStatus?.ready}
              onClick={() => void handlePreviewAccurateApi()}
              className="min-h-9 rounded-full bg-[var(--brand-700)] px-4 py-1.5 text-xs font-bold text-white hover:bg-[var(--brand-600)] disabled:opacity-45"
            >
              {accBusy ? 'Menarik Data...' : 'Tarik Preview Accurate'}
            </button>
          </div>
        </div>

        {accPreview && (
          <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <p className="font-bold text-[var(--ink-primary)]">
                  Hasil Tarikan {accPreview.dbName}: {accPreview.newProducts.length} barang aktif baru •{' '}
                  {accPreview.hppChanges.length} kandidat HPP (faktur/avgCost) siap dicek di Approval Harga •{' '}
                  {accPreview.deactivatedItems.length} disuspend ({accPreview.skippedByCategory} di-skip kategori)
                </p>
                {typeof accPreview.invoicesScannedCount === 'number' && (
                  <p className="text-[11px] text-[var(--ink-secondary)]">
                    Faktur pembelian dipindai sejak {accPreview.cutoffDate}: {accPreview.invoicesScannedCount} faktur
                    {(accPreview.failedInvoiceDetailsCount ?? 0) > 0 && (
                      <span className="ml-2 font-semibold text-amber-700">
                        • {accPreview.failedInvoiceDetailsCount} faktur gagal dimuat detailnya
                      </span>
                    )}
                  </p>
                )}
              </div>
              <button
                type="button"
                disabled={accBusy}
                onClick={() => void handleApplyAccurateApi()}
                className="min-h-9 rounded-full bg-[var(--brand-700)] px-4 py-1.5 text-xs font-bold text-white hover:bg-[var(--brand-600)]"
              >
                Kirim ke Master &amp; Approval Harga
              </button>
            </div>

            {accPreview.hppChanges.length > 0 && (
              <div className="max-h-64 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-white">
                <table className="w-full text-left text-[11px] tabular-nums">
                  <thead className="sticky top-0 bg-[var(--bg-subtle)] text-[10px] font-bold uppercase text-[var(--ink-muted)]">
                    <tr>
                      <th className="px-3 py-2">Produk</th>
                      <th className="px-3 py-2">Faktur / Sumber</th>
                      <th className="px-3 py-2 text-right">HPP Lama</th>
                      <th className="px-3 py-2 text-right">HPP Baru (/Pcs)</th>
                      <th className="px-3 py-2">Keterangan Satuan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {accPreview.hppChanges.slice(0, 60).map((c, idx) => {
                      const isSuspect = Boolean(c.notes?.includes('[CEK SATUAN'));
                      return (
                        <tr key={`${c.kode_barang}-${c.invoice_no ?? 'x'}-${idx}`} className={isSuspect ? 'bg-amber-50/70' : ''}>
                          <td className="px-3 py-1.5 font-semibold text-[var(--ink-primary)]">
                            <span className="font-mono-code mr-1.5 text-[10px] text-[var(--ink-muted)]">{c.kode_barang}</span>
                            {c.nama_produk}
                          </td>
                          <td className="px-3 py-1.5 text-[var(--ink-secondary)]">
                            {c.invoice_no ?? '-'} {c.supplier_name ? `• ${c.supplier_name}` : ''}
                          </td>
                          <td className="px-3 py-1.5 text-right text-[var(--ink-muted)]">
                            {formatUnitCost(c.hpp_lama)}
                          </td>
                          <td className="px-3 py-1.5 text-right font-bold text-[var(--ink-primary)]">
                            {formatUnitCost(c.hpp_baru)}
                            {isSuspect && (
                              <span className="ml-1.5 rounded-full bg-amber-200 px-1.5 py-0.5 text-[9px] font-bold text-amber-950">
                                Cek Satuan
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-1.5 text-[10px] text-[var(--ink-secondary)]">
                            {c.notes ?? '-'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {accPreview.hppChanges.length > 60 && (
                  <p className="border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 text-[10px] text-[var(--ink-muted)]">
                    Menampilkan 60 dari {accPreview.hppChanges.length} kandidat HPP. Kirim ke Approval Harga untuk melihat seluruh daftar.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-[var(--danger-50)] p-3 text-sm font-medium text-[var(--danger-600)]"
        >
          {errorMsg}
        </div>
      )}

      {/* Form Tambah Produk Baru */}
      {showNewForm && (
        <form
          onSubmit={handleCreateProduct}
          className="grid gap-4 rounded-xl border border-[var(--border-strong)] bg-white p-5 sm:grid-cols-2 lg:grid-cols-5"
        >
          <div>
            <label htmlFor="new-kode" className="mb-1 block text-xs font-semibold">
              Kode Barang (Accurate)
            </label>
            <input
              id="new-kode"
              type="text"
              required
              value={newKode}
              onChange={(e) => setNewKode(e.target.value)}
              placeholder="100999"
              className="min-h-11 w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-sm"
            />
          </div>
          <div className="lg:col-span-2">
            <label htmlFor="new-nama" className="mb-1 block text-xs font-semibold">
              Nama Produk
            </label>
            <input
              id="new-nama"
              type="text"
              required
              value={newNama}
              onChange={(e) => setNewNama(e.target.value)}
              placeholder="Contoh: 16 oz Oval 8 gr"
              className="min-h-11 w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="new-cat" className="mb-1 block text-xs font-semibold">
              Kategori
            </label>
            <select
              id="new-cat"
              value={newCategoryId}
              onChange={(e) => setNewCategoryId(e.target.value)}
              className="min-h-11 w-full rounded-lg border border-[var(--border-strong)] bg-white px-3 py-2 text-sm"
            >
              {payload.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="new-hpp" className="mb-1 block text-xs font-semibold">
              HPP Beli Awal (Rp)
            </label>
            <input
              id="new-hpp"
              type="text"
              inputMode="decimal"
              value={newHpp}
              onChange={(e) => setNewHpp(e.target.value.replace(/[^0-9.]/g, ''))}
              placeholder="0"
              className="tabular-nums min-h-11 w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-right text-sm"
            />
          </div>
          <div className="flex items-center justify-end gap-2 sm:col-span-2 lg:col-span-5">
            <label htmlFor="new-satuan" className="mr-auto flex items-center gap-2 text-xs font-semibold">
              Satuan:
              <input
                id="new-satuan"
                type="text"
                value={newSatuan}
                onChange={(e) => setNewSatuan(e.target.value)}
                className="min-h-10 w-24 rounded-lg border border-[var(--border-strong)] px-2.5 py-1 text-sm"
              />
            </label>
            <button
              type="button"
              onClick={() => setShowNewForm(false)}
              className="min-h-10 rounded-lg border border-[var(--border-strong)] px-4 py-2 text-xs font-semibold"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-10 rounded-lg bg-[var(--brand-700)] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
            >
              Simpan Produk
            </button>
          </div>
        </form>
      )}

      {/* Panel Import Excel Accurate */}
      <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-white p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <FileSpreadsheet className="mt-0.5 h-5 w-5 text-[var(--brand-700)]" aria-hidden="true" />
            <div>
              <h3 className="text-sm font-bold text-[var(--ink-primary)]">
                Import Excel / CSV dari Accurate Online
              </h3>
              <p className="text-xs text-[var(--ink-secondary)]">
                Pilih mode: import daftar barang baru dari Accurate atau ajukan update HPP dari
                faktur pembelian.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void downloadTemplate()}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-white px-3 py-2 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Unduh Template
            </button>
            <label
              htmlFor={fileInputId}
              className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--brand-700)] px-3.5 py-2 text-xs font-bold text-white hover:bg-[var(--brand-600)]"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Pilih File Excel/CSV
              <input
                id={fileInputId}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={(e) => void handleExcelUpload(e)}
                className="visually-hidden"
              />
            </label>
          </div>
        </div>

        {/* Pilihan Mode Import */}
        <fieldset className="flex flex-wrap items-center gap-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-page)] p-3">
          <legend className="px-1 text-xs font-bold text-[var(--ink-secondary)]">
            Mode Import Excel
          </legend>
          <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--ink-primary)]">
            <input
              type="radio"
              name="importMode"
              checked={importMode === 'MASTER_ITEM'}
              onChange={() => {
                setImportMode('MASTER_ITEM');
                setCandidates([]);
                setSelectedRows(new Set());
              }}
              className="h-4 w-4 accent-[var(--brand-700)]"
            />
            Import Master Barang Baru (Kode + Nama + Kategori + HPP Awal)
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--ink-primary)]">
            <input
              type="radio"
              name="importMode"
              checked={importMode === 'PURCHASE_INVOICE'}
              onChange={() => {
                setImportMode('PURCHASE_INVOICE');
                setCandidates([]);
                setSelectedRows(new Set());
              }}
              className="h-4 w-4 accent-[var(--brand-700)]"
            />
            Update HPP Faktur Pembelian (Masuk Antrean Approval)
          </label>

          {importMode === 'MASTER_ITEM' && (
            <div className="ml-auto flex items-center gap-2">
              <label htmlFor={fallbackCatId} className="text-xs font-semibold text-[var(--ink-secondary)]">
                Kategori Default (bila kosong):
              </label>
              <select
                id={fallbackCatId}
                value={fallbackCategoryId}
                onChange={(e) => setFallbackCategoryId(e.target.value)}
                className="min-h-9 rounded-lg border border-[var(--border-strong)] bg-white px-2.5 py-1 text-xs font-semibold"
              >
                {payload.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </fieldset>

        {candidates.length > 0 && (
          <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[var(--ink-primary)]">
                Preview ({fileName}): {candidates.length} baris terbaca, {selectedRows.size} dipilih.
              </p>
              <button
                type="button"
                disabled={busy || selectedRows.size === 0}
                onClick={() => void handleSubmitExcelBatch()}
                className="min-h-10 rounded-lg bg-[var(--brand-700)] px-4 py-2 text-xs font-bold text-white hover:bg-[var(--brand-600)] disabled:opacity-50"
              >
                {importMode === 'MASTER_ITEM'
                  ? `Simpan ${selectedRows.size} Produk ke Master`
                  : `Kirim ${selectedRows.size} Baris ke Antrean Approval`}
              </button>
            </div>

            <div className="table-wrapper">
              <table className="pricelist-table tabular-nums">
                <thead>
                  <tr>
                    <th scope="col">Pilih</th>
                    <th scope="col">Kode &amp; Nama di File</th>
                    {importMode === 'MASTER_ITEM' ? (
                      <>
                        <th scope="col">Kategori</th>
                        <th scope="col">Satuan</th>
                        <th scope="col">HPP Beli Awal</th>
                      </>
                    ) : (
                      <>
                        <th scope="col">Cocok dengan Produk</th>
                        <th scope="col">HPP Lama</th>
                        <th scope="col">Harga Beli Baru</th>
                        <th scope="col">Faktur / Supplier</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {candidates.map((c) => {
                    const matched = c.matchedProduct;
                    const checked = selectedRows.has(c.rowIndex);
                    const disabledCheck =
                      importMode === 'PURCHASE_INVOICE' ? !matched : !c.kode_barang || !c.nama_produk;

                    return (
                      <tr key={c.rowIndex}>
                        <td className="text-center">
                          <input
                            type="checkbox"
                            disabled={disabledCheck}
                            checked={checked}
                            aria-label={`Pilih baris ${c.rowIndex} ${c.nama_produk}`}
                            onChange={(e) => {
                              const next = new Set(selectedRows);
                              if (e.target.checked) next.add(c.rowIndex);
                              else next.delete(c.rowIndex);
                              setSelectedRows(next);
                            }}
                            className="h-4 w-4 accent-[var(--brand-700)]"
                          />
                        </td>
                        <th scope="row">
                          <div className="text-xs font-semibold">{c.nama_produk}</div>
                          <div className="font-mono-code text-[11px] text-[var(--ink-muted)]">
                            {c.kode_barang || 'Tanpa Kode'}
                          </div>
                        </th>

                        {importMode === 'MASTER_ITEM' ? (
                          <>
                            <td className="text-left">
                              <select
                                aria-label={`Kategori baris ${c.rowIndex}`}
                                value={rowCategoryOverrides[c.rowIndex] || fallbackCategoryId}
                                onChange={(e) =>
                                  setRowCategoryOverrides((prev) => ({
                                    ...prev,
                                    [c.rowIndex]: e.target.value,
                                  }))
                                }
                                className="min-h-9 rounded-lg border border-[var(--border-strong)] bg-white px-2 py-1 text-xs font-semibold"
                              >
                                {payload.categories.map((cat) => (
                                  <option key={cat.id} value={cat.id}>
                                    {cat.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="text-left text-xs">{c.satuan}</td>
                            <td className="font-bold">{formatRupiah(c.hpp_baru)}</td>
                          </>
                        ) : (
                          <>
                            <td className="text-left">
                              {matched ? (
                                <span className="text-xs font-semibold text-[var(--brand-700)]">
                                  {matched.nama_produk}
                                </span>
                              ) : (
                                <span className="text-xs font-semibold text-[var(--danger-600)]">
                                  Tidak ditemukan di master
                                </span>
                              )}
                            </td>
                            <td>{matched ? formatRupiah(matched.hpp_beli) : '—'}</td>
                            <td className="font-bold">{formatRupiah(c.hpp_baru)}</td>
                            <td className="text-left text-xs text-[var(--ink-secondary)]">
                              {c.invoice_no ?? '-'} {c.supplier_name ? `• ${c.supplier_name}` : ''}
                            </td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Editor HPP Satuan + Daftar Produk */}
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-white p-4 lg:col-span-3">
          <div>
            <label htmlFor={searchId} className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
              Pilih Produk untuk Edit HPP / Pengaman Harga Khusus
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
                aria-hidden="true"
              />
              <input
                id={searchId}
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Cari produk atau kode..."
                className="min-h-11 w-full rounded-lg border border-[var(--border-strong)] py-2 pr-3 pl-9 text-sm"
              />
            </div>
          </div>

          {filteredProducts.length === 0 ? (
            <div className="rounded-lg border border-[var(--border-subtle)] p-6 text-center text-xs text-[var(--ink-secondary)]">
              Belum ada produk di master. Gunakan menu Import Master Barang dari Accurate atau tombol
              Tambah Produk Baru di atas.
            </div>
          ) : (
            <div className="max-h-96 divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-lg border border-[var(--border-subtle)]">
              {filteredProducts.map((p) => {
                const active = editingProduct?.id === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => selectForEdit(p)}
                    className={`flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition ${
                      active ? 'bg-[var(--brand-50)]' : 'bg-white hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <div>
                      <div className="text-sm font-semibold text-[var(--ink-primary)]">
                        {p.nama_produk}
                      </div>
                      <div className="text-xs text-[var(--ink-muted)]">
                        <span className="font-mono-code">{p.kode_barang}</span> • {p.category_name}
                      </div>
                    </div>
                    <div className="tabular-nums text-right">
                      <div className="text-xs font-bold text-[var(--ink-primary)]">
                        HPP: {formatNumber(p.hpp_beli)}
                      </div>
                      <div className="text-[11px] text-[var(--ink-secondary)]">
                        Pengaman Harga: +{formatNumber(p.ongkir_efektif_rp)}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-white p-5 lg:col-span-2">
          {editingProduct ? (
            <form onSubmit={handleProposeSingle} className="space-y-4">
              <div className="border-b border-[var(--border-subtle)] pb-3">
                <span className="text-xs font-bold uppercase text-[var(--brand-700)]">
                  {editingProduct.category_name}
                </span>
                <h3 className="text-base font-bold text-[var(--ink-primary)]">
                  {editingProduct.nama_produk}
                </h3>
                <p className="text-xs text-[var(--ink-secondary)]">
                  HPP Beli Saat Ini: <strong>{formatRupiah(editingProduct.hpp_beli)}</strong>
                </p>
              </div>

              <div>
                <label htmlFor={hppInputId} className="mb-1 block text-xs font-semibold">
                  HPP Beli Baru (Rp)
                </label>
                <input
                  id={hppInputId}
                  type="text"
                  inputMode="decimal"
                  required
                  value={hppBaruInput}
                  onChange={(e) => setHppBaruInput(e.target.value.replace(/[^0-9.]/g, ''))}
                  className="tabular-nums min-h-11 w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-right text-sm font-bold"
                />
              </div>

              <div>
                <label htmlFor={ongkirInputId} className="mb-1 block text-xs font-semibold">
                  Pengaman Harga Khusus Item Ini (Opsional — kosongkan untuk ikut kategori)
                </label>
                <input
                  id={ongkirInputId}
                  type="text"
                  inputMode="decimal"
                  value={ongkirOverrideInput}
                  onChange={(e) => setOngkirOverrideInput(e.target.value.replace(/[^0-9.]/g, ''))}
                  placeholder={`Default kategori: ${formatNumber(editingProduct.ongkir_efektif_rp)}`}
                  className="tabular-nums min-h-11 w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-right text-sm"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor={invoiceInputId} className="mb-1 block text-xs font-semibold">
                    No. Faktur (Opsional)
                  </label>
                  <input
                    id={invoiceInputId}
                    type="text"
                    value={invoiceNoInput}
                    onChange={(e) => setInvoiceNoInput(e.target.value)}
                    placeholder="FP-..."
                    className="min-h-11 w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor={supplierInputId} className="mb-1 block text-xs font-semibold">
                    Supplier (Opsional)
                  </label>
                  <input
                    id={supplierInputId}
                    type="text"
                    value={supplierInput}
                    onChange={(e) => setSupplierInput(e.target.value)}
                    placeholder="Nama supplier"
                    className="min-h-11 w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label htmlFor={notesInputId} className="mb-1 block text-xs font-semibold">
                  Catatan (Opsional)
                </label>
                <input
                  id={notesInputId}
                  type="text"
                  value={notesInput}
                  onChange={(e) => setNotesInput(e.target.value)}
                  placeholder="Alasan penyesuaian HPP"
                  className="min-h-11 w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingProduct(null)}
                  className="min-h-11 rounded-lg border border-[var(--border-strong)] px-4 py-2 text-xs font-semibold"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-11 rounded-lg bg-[var(--brand-700)] px-4 py-2 text-xs font-bold text-white hover:bg-[var(--brand-600)] disabled:opacity-50"
                >
                  {busy ? 'Mengirim...' : 'Ajukan Perubahan HPP'}
                </button>
              </div>
            </form>
          ) : (
            <div className="flex h-full min-h-60 flex-col items-center justify-center text-center text-sm text-[var(--ink-secondary)]">
              <p className="font-semibold text-[var(--ink-primary)]">Belum ada produk dipilih</p>
              <p className="mt-1 max-w-xs text-xs">
                Klik salah satu produk di daftar sebelah kiri untuk mengubah HPP Beli atau mengatur
                pengaman harga khusus.
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
