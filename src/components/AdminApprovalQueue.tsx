import { useId, useMemo, useState } from 'react';
import { CheckCircle2, Clock, Download, RefreshCw, Search, TrendingUp, XCircle } from 'lucide-react';
import type {
  Category,
  HppChangeRequest,
  HppRequestStatus,
  PricelistProduct,
} from '../types/pricing';
import {
  approveAllHighestHppRequests,
  approveAllLowerHppRequests,
  approveAllNewProductsHppRequests,
  decideHppChangeRequest,
  decideSelectedHppRequests,
  rejectAllLowerHppRequests,
} from '../services/pricelistService';
import {
  ceilRupiah,
  classifyHppChange,
  formatNumber,
  formatRupiah,
  formatUnitCost,
  summarizeHppRequests,
} from '../utils/pricing';
import { ConfirmDialog } from './ConfirmDialog';
import { ProductEditModal, type ProductApprovalContext } from './ProductEditModal';

function isUnitAnomalyNote(notes: string | null | undefined): boolean {
  return Boolean(notes && notes.includes('[CEK SATUAN'));
}

function getJakartaTodayIso(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

function shiftIsoDays(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function getRequestEffDate(r: HppChangeRequest): string {
  if (r.invoice_date && r.invoice_date.trim().length >= 10) {
    return r.invoice_date.trim().slice(0, 10);
  }
  const parsed = new Date(r.created_at);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
  }
  return String(r.created_at).slice(0, 10);
}

function formatShortDateLabel(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

function sortByProductName(items: HppChangeRequest[]): HppChangeRequest[] {
  return [...items].sort((a, b) =>
    (a.nama_produk ?? a.product_id).localeCompare(b.nama_produk ?? b.product_id)
  );
}

function pickBestPendingByProduct(items: HppChangeRequest[]): Map<string, HppChangeRequest> {
  const hasNormal = new Set<string>();
  for (const r of items) {
    if (r.status === 'PENDING' && !isUnitAnomalyNote(r.notes)) {
      hasNormal.add(r.product_id);
    }
  }
  const winners = new Map<string, HppChangeRequest>();
  for (const r of items) {
    if (r.status !== 'PENDING') continue;
    if (hasNormal.has(r.product_id) && isUnitAnomalyNote(r.notes)) continue;
    const prev = winners.get(r.product_id);
    if (
      !prev ||
      r.hpp_baru > prev.hpp_baru ||
      (r.hpp_baru === prev.hpp_baru &&
        `${getRequestEffDate(r)}|${r.created_at}`.localeCompare(
          `${getRequestEffDate(prev)}|${prev.created_at}`
        ) > 0)
    ) {
      winners.set(r.product_id, r);
    }
  }
  return winners;
}

interface ApprovalPreviewListProps {
  items: HppChangeRequest[];
  actionKind: 'APPROVE' | 'REJECT';
  onEditManual?: (req: HppChangeRequest) => void;
}

function ApprovalPreviewList({ items, actionKind, onEditManual }: ApprovalPreviewListProps) {
  if (items.length === 0) return null;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs font-semibold text-[var(--ink-secondary)]">
        <span>
          Daftar {actionKind === 'APPROVE' ? 'yang akan disetujui' : 'yang akan ditolak'} ({items.length})
        </span>
        <span className="text-[11px] font-normal text-[var(--ink-muted)]">
          Cek HPP Lama, Nilai Satuan &amp; HPP Baru sebelum konfirmasi
        </span>
      </div>
      <div className="max-h-64 divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)]">
        {items.map((req) => {
          const diff = req.hpp_baru - req.hpp_lama;
          const diffPct =
            req.hpp_lama > 0 ? ((diff / req.hpp_lama) * 100).toFixed(1) : null;
          const nilaiSatuan = ceilRupiah(req.nilai_satuan_accurate ?? 0);

          return (
            <div
              key={req.id}
              className="flex flex-col gap-1.5 px-3 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-bold text-[var(--ink-primary)]">
                    {req.nama_produk ?? req.product_id}
                  </span>
                  {req.kode_barang && (
                    <span className="font-mono-code text-[11px] text-[var(--ink-muted)]">
                      ({req.kode_barang})
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                  {req.invoice_no ? `#${req.invoice_no}` : req.source}
                  {req.invoice_date ? ` • ${req.invoice_date}` : ''}
                  {req.supplier_name ? ` • ${req.supplier_name}` : ''}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                <div className="text-left sm:text-right">
                  <div className="tabular-nums flex items-center gap-1.5">
                    <span className="text-[var(--ink-muted)]">
                      {formatUnitCost(req.hpp_lama)}
                    </span>
                    <span aria-hidden="true" className="text-[var(--ink-muted)]">
                      →
                    </span>
                    <strong
                      className={
                        actionKind === 'REJECT'
                          ? 'text-[var(--danger-600)]'
                          : 'text-[var(--brand-700)]'
                      }
                    >
                      {formatUnitCost(req.hpp_baru)}
                    </strong>
                    <span
                      className={`font-semibold ${
                        diff > 0
                          ? 'text-[var(--danger-600)]'
                          : diff < 0
                            ? 'text-[var(--brand-700)]'
                            : 'text-[var(--ink-muted)]'
                      }`}
                    >
                      ({diff > 0 ? `+${formatNumber(diff)}` : formatNumber(diff)}
                      {diffPct !== null ? ` / ${diff > 0 ? '+' : ''}${diffPct}%` : ''})
                    </span>
                  </div>
                  <p className="tabular-nums text-[10px] text-[var(--ink-muted)]">
                    Nilai Satuan: {nilaiSatuan > 0 ? formatUnitCost(nilaiSatuan) : '—'}
                  </p>
                </div>

                {onEditManual && (
                  <button
                    type="button"
                    onClick={() => onEditManual(req)}
                    className="rounded-lg border border-[var(--border-strong)] bg-white px-2 py-1 text-[11px] font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    Isi Manual
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface AdminApprovalQueueProps {
  requests: HppChangeRequest[];
  loading: boolean;
  products?: PricelistProduct[];
  categories?: Category[];
  onRefresh: () => Promise<void>;
  onDecided: (message: string) => Promise<void>;
  onProductSaved?: (message: string) => Promise<void>;
}

export function AdminApprovalQueue({
  requests,
  loading,
  products,
  categories,
  onRefresh,
  onDecided,
  onProductSaved,
}: AdminApprovalQueueProps) {
  const todayIso = useMemo(() => getJakartaTodayIso(), []);
  const sevenDaysAgoIso = useMemo(() => shiftIsoDays(todayIso, -6), [todayIso]);

  const [editingTarget, setEditingTarget] = useState<{
    product: PricelistProduct;
    context: ProductApprovalContext;
  } | null>(null);

  const productMap = useMemo(
    () => new Map((products ?? []).map((p) => [p.id, p])),
    [products]
  );
  const canOpenProductModal = (categories?.length ?? 0) > 0;

  function openProductEditor(req: HppChangeRequest) {
    if (!canOpenProductModal) return;
    const matched = productMap.get(req.product_id);
    const fallbackCategoryId =
      categories?.find((c) => c.name === req.category_name)?.id ?? categories?.[0]?.id ?? '';
    const targetProduct: PricelistProduct = matched ?? {
      id: req.product_id,
      kode_barang: req.kode_barang ?? '',
      nama_produk: req.nama_produk ?? '',
      category_id: fallbackCategoryId,
      category_name: req.category_name ?? '',
      satuan: 'Pcs',
      hpp_beli: req.hpp_lama,
      penyesuaian_pasar_rp: 0,
      konversi_satuan: 1,
      ongkir_override_rp: null,
      ongkir_efektif_rp: 0,
      hpp_efektif: req.hpp_lama,
      nilai_satuan_accurate: req.nilai_satuan_accurate ?? 0,
      is_active: true,
      tiers: [],
    };
    setEditingTarget({
      product: targetProduct,
      context: {
        hppLama: req.hpp_lama,
        nilaiSatuan: req.nilai_satuan_accurate ?? matched?.nilai_satuan_accurate ?? 0,
        hppBaru: req.hpp_baru,
        invoiceNo: req.invoice_no,
        supplierName: req.supplier_name,
      },
    });
  }

  const [statusFilter, setStatusFilter] = useState<'ALL' | HppRequestStatus>('PENDING');
  const [deltaFilter, setDeltaFilter] = useState<'ALL' | 'UP' | 'DOWN' | 'NEW'>('ALL');
  const [dateFrom, setDateFrom] = useState(() => shiftIsoDays(getJakartaTodayIso(), -6));
  const [dateTo, setDateTo] = useState(() => getJakartaTodayIso());
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyAnomaly, setOnlyAnomaly] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState<{
    req: HppChangeRequest;
    decision: 'APPROVE' | 'REJECT';
  } | null>(null);
  const [decisionNotes, setDecisionNotes] = useState('');
  const [confirmBatchOpen, setConfirmBatchOpen] = useState(false);
  const [confirmNewProductsOpen, setConfirmNewProductsOpen] = useState(false);
  const [confirmApproveLowerOpen, setConfirmApproveLowerOpen] = useState(false);
  const [confirmRejectLowerOpen, setConfirmRejectLowerOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedBatchDecision, setSelectedBatchDecision] = useState<'APPROVE' | 'REJECT' | null>(null);
  const [selectedDecisionNotes, setSelectedDecisionNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const notesId = useId();
  const selectedNotesId = useId();
  const tableCaptionId = useId();

  const {
    dateChips,
    todayPendingCount,
    last7PendingCount,
    dateScopeLabel,
    dateScopedRequests,
  } = useMemo(() => {
    const byDay = new Map<string, number>();
    let todayCnt = 0;
    let last7Cnt = 0;

    for (const r of requests) {
      if (r.status !== 'PENDING') continue;
      const eff = getRequestEffDate(r);
      byDay.set(eff, (byDay.get(eff) ?? 0) + 1);
      if (eff === todayIso) todayCnt += 1;
      if (eff >= sevenDaysAgoIso && eff <= todayIso) last7Cnt += 1;
    }

    const chips = Array.from(byDay.entries())
      .filter(([d]) => d !== todayIso)
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, 7)
      .map(([iso, count]) => ({ iso, count, label: formatShortDateLabel(iso) }));

    const scoped = requests.filter((r) => {
      if (!dateFrom && !dateTo) return true;
      const eff = getRequestEffDate(r);
      if (dateFrom && eff < dateFrom) return false;
      if (dateTo && eff > dateTo) return false;
      return true;
    });

    let label = 'Semua Tanggal';
    if (dateFrom === sevenDaysAgoIso && dateTo === todayIso) {
      label = `7 Hari Terakhir (${formatShortDateLabel(sevenDaysAgoIso)}–${formatShortDateLabel(todayIso)})`;
    } else if (dateFrom && dateFrom === dateTo) {
      label = dateFrom === todayIso ? `Hari Ini (${formatShortDateLabel(todayIso)})` : formatShortDateLabel(dateFrom);
    } else if (dateFrom || dateTo) {
      label = `${dateFrom ? formatShortDateLabel(dateFrom) : 'Awal'}–${dateTo ? formatShortDateLabel(dateTo) : 'Hari Ini'}`;
    }

    return {
      dateChips: chips,
      todayPendingCount: todayCnt,
      last7PendingCount: last7Cnt,
      dateScopeLabel: label,
      dateScopedRequests: scoped,
    };
  }, [requests, dateFrom, dateTo, todayIso, sevenDaysAgoIso]);

  const {
    highestRisingIdByProduct,
    highestRisingCandidates,
    newProductCandidates,
    lowerSafeCandidates,
    lowerRejectCandidates,
    risingProductCount,
    newProductCount,
    lowerOnlyProductCount,
    lowerPendingCount,
    pendingIdsSet,
  } = useMemo(() => {
    const pendingSet = new Set<string>();
    const lowerReqs: HppChangeRequest[] = [];

    for (const r of dateScopedRequests) {
      if (r.status === 'PENDING') {
        pendingSet.add(r.id);
        if (r.hpp_lama > 0 && r.hpp_baru <= r.hpp_lama) {
          lowerReqs.push(r);
        }
      }
    }

    const bestCandidateByProduct = pickBestPendingByProduct(dateScopedRequests);
    const risingWinnerIds = new Map<string, string>();
    const risingList: HppChangeRequest[] = [];
    const newList: HppChangeRequest[] = [];
    const lowerSafeList: HppChangeRequest[] = [];

    for (const [productId, winner] of bestCandidateByProduct.entries()) {
      const nilaiSatuan = ceilRupiah(winner.nilai_satuan_accurate ?? 0);

      // Opsi X: Produk Baru (HPP Lama = 0) dipisah dari ACC Semua Tertinggi
      if (winner.hpp_lama <= 0) {
        if (winner.hpp_baru > 0 && (nilaiSatuan <= 0 || winner.hpp_baru > nilaiSatuan)) {
          newList.push(winner);
        }
        continue;
      }

      // Produk existing (HPP Lama > 0): WAJIB Nilai Satuan > 0 DAN HPP Baru > Nilai Satuan
      if (nilaiSatuan <= 0 || winner.hpp_baru <= nilaiSatuan) continue;

      if (winner.hpp_baru > winner.hpp_lama) {
        risingWinnerIds.set(productId, winner.id);
        risingList.push(winner);
      } else {
        lowerSafeList.push(winner);
      }
    }

    return {
      highestRisingIdByProduct: risingWinnerIds,
      highestRisingCandidates: sortByProductName(risingList),
      newProductCandidates: sortByProductName(newList),
      lowerSafeCandidates: sortByProductName(lowerSafeList),
      lowerRejectCandidates: sortByProductName(lowerReqs),
      risingProductCount: risingWinnerIds.size,
      newProductCount: newList.length,
      lowerOnlyProductCount: lowerSafeList.length,
      lowerPendingCount: lowerReqs.length,
      pendingIdsSet: pendingSet,
    };
  }, [dateScopedRequests]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = dateScopedRequests.filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (onlyAnomaly && !isUnitAnomalyNote(r.notes)) return false;
      if (deltaFilter !== 'ALL' && classifyHppChange(r.hpp_lama, r.hpp_baru) !== deltaFilter) {
        return false;
      }
      if (q) {
        const hay = `${r.kode_barang ?? ''} ${r.nama_produk ?? ''} ${r.category_name ?? ''} ${r.invoice_no ?? ''} ${r.supplier_name ?? ''} ${r.notes ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (statusFilter === 'PENDING') {
      list.sort((a, b) => {
        const dateCmp = getRequestEffDate(b).localeCompare(getRequestEffDate(a));
        if (dateCmp !== 0) return dateCmp;
        const nameCmp = (a.nama_produk ?? a.product_id).localeCompare(
          b.nama_produk ?? b.product_id
        );
        if (nameCmp !== 0) return nameCmp;
        return b.hpp_baru - a.hpp_baru;
      });
    }
    return list;
  }, [dateScopedRequests, statusFilter, onlyAnomaly, deltaFilter, searchQuery]);

  const recapSummary = useMemo(() => summarizeHppRequests(filtered), [filtered]);

  const effectiveSelectedIds = useMemo(
    () => selectedIds.filter((id) => pendingIdsSet.has(id)),
    [selectedIds, pendingIdsSet]
  );

  const effectiveSelectedSet = useMemo(
    () => new Set(effectiveSelectedIds),
    [effectiveSelectedIds]
  );

  const selectedPreviewCandidates = useMemo(() => {
    if (!selectedBatchDecision) return [];
    const chosenRows = requests.filter(
      (r) => r.status === 'PENDING' && effectiveSelectedSet.has(r.id)
    );
    if (selectedBatchDecision === 'REJECT') {
      return sortByProductName(chosenRows);
    }
    return sortByProductName(Array.from(pickBestPendingByProduct(chosenRows).values()));
  }, [requests, effectiveSelectedSet, selectedBatchDecision]);

  const selectableFilteredIds = useMemo(
    () => filtered.filter((r) => r.status === 'PENDING').map((r) => r.id),
    [filtered]
  );

  const allFilteredSelected =
    selectableFilteredIds.length > 0 &&
    selectableFilteredIds.every((id) => effectiveSelectedSet.has(id));

  function toggleSelectRow(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function toggleSelectAllFiltered() {
    if (allFilteredSelected) {
      const visibleSet = new Set(selectableFilteredIds);
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...selectableFilteredIds])));
    }
  }

  const pendingCount = useMemo(
    () => requests.filter((r) => r.status === 'PENDING').length,
    [requests]
  );

  const pendingAnomalyCount = useMemo(
    () => requests.filter((r) => r.status === 'PENDING' && isUnitAnomalyNote(r.notes)).length,
    [requests]
  );

  async function confirmDecision() {
    if (!pendingAction) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await decideHppChangeRequest(
        pendingAction.req.id,
        pendingAction.decision,
        decisionNotes.trim() || undefined
      );
      const label =
        pendingAction.decision === 'APPROVE'
          ? `Perubahan HPP ${pendingAction.req.nama_produk ?? ''} disetujui.`
          : `Perubahan HPP ${pendingAction.req.nama_produk ?? ''} ditolak.`;
      setPendingAction(null);
      setDecisionNotes('');
      await onDecided(label);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memproses persetujuan.');
    } finally {
      setBusy(false);
    }
  }

  async function handleExportRecapExcel() {
    if (filtered.length === 0) return;
    setExportBusy(true);
    setErrorMsg(null);
    try {
      const XLSX = await import('xlsx');
      const printedAt = new Date();
      const statusLabel =
        statusFilter === 'PENDING'
          ? 'Menunggu ACC'
          : statusFilter === 'APPROVED'
            ? 'Disetujui'
            : statusFilter === 'REJECTED'
              ? 'Ditolak'
              : 'Semua Riwayat';
      const deltaLabel =
        deltaFilter === 'UP'
          ? 'Naik HPP (+)'
          : deltaFilter === 'DOWN'
            ? 'Turun HPP (-)'
            : deltaFilter === 'NEW'
              ? 'HPP Baru (dari Rp 0)'
              : 'Semua Selisih';

      const summarySheet = XLSX.utils.json_to_sheet([
        { Indikator: 'Tanggal Cetak', Nilai: printedAt.toLocaleString('id-ID') },
        { Indikator: 'Filter Status', Nilai: statusLabel },
        { Indikator: 'Filter Tipe Selisih', Nilai: deltaLabel },
        {
          Indikator: 'Rentang Tanggal (Faktur/Pengajuan)',
          Nilai: `${dateFrom || 'Awal'} s/d ${dateTo || 'Hari Ini'}`,
        },
        { Indikator: 'Kata Kunci Pencarian', Nilai: searchQuery.trim() || '-' },
        { Indikator: 'Total Baris Tampil', Nilai: recapSummary.totalRows },
        { Indikator: 'Jumlah Produk Unik', Nilai: recapSummary.uniqueProducts },
        { Indikator: 'Naik HPP (+)', Nilai: recapSummary.naikCount },
        { Indikator: 'Kenaikan HPP Maksimum (Rp)', Nilai: recapSummary.maxNaikRp },
        { Indikator: 'Turun HPP (-)', Nilai: recapSummary.turunCount },
        { Indikator: 'Penurunan HPP Maksimum (Rp)', Nilai: recapSummary.maxTurunRp },
        { Indikator: 'Barang Baru (HPP Lama 0)', Nilai: recapSummary.baruCount },
      ]);

      const detailRows = filtered.map((req, idx) => {
        const diff = req.hpp_baru - req.hpp_lama;
        const diffPct =
          req.hpp_lama > 0 ? Number(((diff / req.hpp_lama) * 100).toFixed(2)) : null;
        const kind = classifyHppChange(req.hpp_lama, req.hpp_baru);
        const kindLabel =
          kind === 'NEW'
            ? 'HPP Baru'
            : kind === 'UP'
              ? 'Naik HPP'
              : kind === 'DOWN'
                ? 'Turun HPP'
                : 'Tetap';
        const nilaiSatuan = ceilRupiah(req.nilai_satuan_accurate ?? 0);
        const missingNilaiSatuan = req.hpp_lama > 0 && nilaiSatuan <= 0;
        const belowNilaiSatuan = nilaiSatuan > 0 && req.hpp_baru <= nilaiSatuan;
        const priorityLabel =
          req.status !== 'PENDING'
            ? '-'
            : isUnitAnomalyNote(req.notes)
              ? 'Cek Satuan'
              : missingNilaiSatuan
                ? 'Nilai Satuan Kosong'
                : belowNilaiSatuan
                  ? 'Di bawah/sama Nilai Satuan'
                  : highestRisingIdByProduct.get(req.product_id) === req.id
                    ? 'Tertinggi (> HPP Lama & > Nilai Satuan)'
                    : req.hpp_lama <= 0
                      ? 'Produk Baru (dari 0)'
                      : req.hpp_baru > req.hpp_lama
                        ? 'Di bawah kandidat tertinggi'
                        : req.hpp_baru < req.hpp_lama
                          ? 'Di bawah HPP Lama (> Nilai Satuan)'
                          : 'Sama dengan HPP Lama';

        return {
          No: idx + 1,
          'Kode Barang': req.kode_barang ?? '-',
          'Nama Produk': req.nama_produk ?? req.product_id,
          Kategori: req.category_name ?? '-',
          Status: req.status,
          Rekomendasi: priorityLabel,
          'Tipe Selisih': kindLabel,
          Sumber: req.source,
          'No. Faktur': req.invoice_no ?? '-',
          'Tgl Faktur': req.invoice_date ?? '-',
          Supplier: req.supplier_name ?? '-',
          'HPP Lama (Rp)': req.hpp_lama,
          'Nilai Satuan Accurate (Rp)': nilaiSatuan,
          'HPP Baru (Rp)': req.hpp_baru,
          'Selisih (Rp)': diff,
          'Selisih (%)': diffPct !== null ? `${diff > 0 ? '+' : ''}${diffPct}%` : '-',
          'Keterangan Satuan / Catatan': req.notes ?? '-',
          'Tgl Pengajuan': req.created_at.slice(0, 10),
          'Tgl Keputusan': req.reviewed_at ? req.reviewed_at.slice(0, 10) : '-',
        };
      });

      const detailSheet = XLSX.utils.json_to_sheet(detailRows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, summarySheet, 'Ringkasan_Rekap');
      XLSX.utils.book_append_sheet(wb, detailSheet, 'Detail_Selisih_HPP');

      const dateTag = printedAt.toISOString().slice(0, 10);
      XLSX.writeFile(wb, `Rekap_Selisih_HPP_Eternal_${dateTag}.xlsx`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat file Excel rekap.');
    } finally {
      setExportBusy(false);
    }
  }

  return (
    <section aria-labelledby="approval-heading" className="space-y-4">
      <div className="apple-card flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="approval-heading" className="text-xl font-bold tracking-[-0.02em] text-[var(--ink-primary)]">
            Approval Perubahan HPP ({pendingCount})
          </h2>
          <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
            Setiap perubahan harga beli dari faktur maupun edit manual wajib disetujui Administrator
            sebelum mengubah pricelist.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {risingProductCount > 0 && (
            <button
              type="button"
              disabled={loading || busy}
              onClick={() => setConfirmBatchOpen(true)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[var(--brand-700)] px-4 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-[var(--brand-600)] disabled:opacity-50"
            >
              <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
              ACC Semua Tertinggi ({risingProductCount} Produk)
            </button>
          )}

          {newProductCount > 0 && (
            <button
              type="button"
              disabled={loading || busy}
              onClick={() => setConfirmNewProductsOpen(true)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-sky-600 bg-sky-50 px-3.5 py-1.5 text-xs font-bold text-sky-900 hover:bg-sky-100 disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              ACC Produk Baru ({newProductCount} Produk)
            </button>
          )}

          {lowerOnlyProductCount > 0 && (
            <button
              type="button"
              disabled={loading || busy}
              onClick={() => setConfirmApproveLowerOpen(true)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-emerald-600 bg-emerald-50 px-3.5 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              ACC di Bawah HPP Lama ({lowerOnlyProductCount} Produk)
            </button>
          )}

          {lowerPendingCount > 0 && (
            <button
              type="button"
              disabled={loading || busy}
              onClick={() => setConfirmRejectLowerOpen(true)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-red-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-[var(--danger-600)] hover:bg-[var(--danger-50)] disabled:opacity-50"
            >
              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Tolak di Bawah HPP Lama ({lowerPendingCount})
            </button>
          )}

          <button
            type="button"
            disabled={loading || exportBusy || filtered.length === 0}
            onClick={() => void handleExportRecapExcel()}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-white px-3.5 py-1.5 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5 text-[var(--brand-700)]" aria-hidden="true" />
            {exportBusy ? 'Menyiapkan...' : `Unduh Rekap Excel (${filtered.length})`}
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => void onRefresh()}
            className="inline-flex min-h-9 items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-white px-3.5 py-1.5 text-xs font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-[var(--ink-muted)] ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Muat Ulang
          </button>
        </div>
      </div>

      {/* Ringkasan Rekap Selisih (Sesuai Filter Aktif) */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-white px-3.5 py-2.5">
          <p className="text-[11px] font-medium text-[var(--ink-muted)]">Rekap Tampil</p>
          <p className="mt-0.5 text-base font-bold text-[var(--ink-primary)] tabular-nums">
            {recapSummary.totalRows}{' '}
            <span className="text-xs font-medium text-[var(--ink-muted)]">
              ({recapSummary.uniqueProducts} produk)
            </span>
          </p>
        </div>
        <div className="rounded-xl border border-[var(--border-subtle)] bg-white px-3.5 py-2.5">
          <p className="text-[11px] font-medium text-[var(--ink-muted)]">Naik HPP (+)</p>
          <p className="mt-0.5 text-base font-bold text-[var(--danger-600)] tabular-nums">
            {recapSummary.naikCount}{' '}
            {recapSummary.maxNaikRp > 0 && (
              <span className="text-xs font-medium text-[var(--ink-muted)]">
                (maks +{formatNumber(recapSummary.maxNaikRp)})
              </span>
            )}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--border-subtle)] bg-white px-3.5 py-2.5">
          <p className="text-[11px] font-medium text-[var(--ink-muted)]">Turun HPP (-)</p>
          <p className="mt-0.5 text-base font-bold text-[var(--brand-700)] tabular-nums">
            {recapSummary.turunCount}{' '}
            {recapSummary.maxTurunRp > 0 && (
              <span className="text-xs font-medium text-[var(--ink-muted)]">
                (maks -{formatNumber(recapSummary.maxTurunRp)})
              </span>
            )}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--border-subtle)] bg-white px-3.5 py-2.5">
          <p className="text-[11px] font-medium text-[var(--ink-muted)]">HPP Baru (dari 0)</p>
          <p className="mt-0.5 text-base font-bold text-[var(--ink-primary)] tabular-nums">
            {recapSummary.baruCount}
          </p>
        </div>
      </div>

      {/* Filter Status, Tipe Selisih & Pencarian */}
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter status approval">
          {(['PENDING', 'APPROVED', 'REJECTED', 'ALL'] as const).map((st) => (
            <button
              key={st}
              type="button"
              aria-pressed={statusFilter === st}
              onClick={() => setStatusFilter(st)}
              className={`min-h-8 rounded-full px-3.5 py-1 text-xs font-medium transition ${
                statusFilter === st
                  ? 'bg-[var(--ink-primary)] text-white'
                  : 'border border-[var(--border-subtle)] bg-white text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              {st === 'PENDING'
                ? `Menunggu ACC (${pendingCount})`
                : st === 'APPROVED'
                  ? 'Disetujui'
                  : st === 'REJECTED'
                    ? 'Ditolak'
                    : 'Semua Riwayat'}
            </button>
          ))}
          {pendingAnomalyCount > 0 && (
            <button
              type="button"
              aria-pressed={onlyAnomaly}
              onClick={() => setOnlyAnomaly((v) => !v)}
              className={`min-h-8 rounded-full px-3.5 py-1 text-xs font-bold transition ${
                onlyAnomaly
                  ? 'bg-amber-600 text-white'
                  : 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
              }`}
            >
              Perlu Cek Satuan ({pendingAnomalyCount})
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter tipe selisih HPP"
            value={deltaFilter}
            onChange={(e) => setDeltaFilter(e.target.value as 'ALL' | 'UP' | 'DOWN' | 'NEW')}
            className="min-h-9 rounded-full border border-[var(--border-subtle)] bg-white px-3 text-xs font-medium text-[var(--ink-primary)]"
          >
            <option value="ALL">Semua Selisih</option>
            <option value="UP">Naik HPP (+)</option>
            <option value="DOWN">Turun HPP (-)</option>
            <option value="NEW">HPP Baru (dari 0)</option>
          </select>

          <div className="flex items-center gap-1.5">
            <input
              type="date"
              aria-label="Tanggal faktur mulai"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="min-h-9 rounded-full border border-[var(--border-subtle)] bg-white px-2.5 text-xs text-[var(--ink-primary)]"
            />
            <span className="text-xs text-[var(--ink-muted)]">–</span>
            <input
              type="date"
              aria-label="Tanggal faktur sampai"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="min-h-9 rounded-full border border-[var(--border-subtle)] bg-white px-2.5 text-xs text-[var(--ink-primary)]"
            />
          </div>

          <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari kode, produk, faktur..."
              aria-label="Cari pengajuan HPP"
              className="min-h-9 w-full rounded-full border border-[var(--border-subtle)] bg-white pl-8 pr-3 text-xs focus:border-[var(--brand-600)] focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Filter Cepat Tanggal: 7 Hari Terakhir, Hari Ini, Per Hari & Semua Tanggal */}
      <div
        className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-white px-3.5 py-2.5"
        role="group"
        aria-label="Filter tanggal faktur per hari dan 7 hari terakhir"
      >
        <span className="mr-1 text-[11px] font-bold text-[var(--ink-muted)]">
          Periode Tampil &amp; ACC:
        </span>
        <button
          type="button"
          aria-pressed={dateFrom === sevenDaysAgoIso && dateTo === todayIso}
          onClick={() => {
            setDateFrom(sevenDaysAgoIso);
            setDateTo(todayIso);
          }}
          className={`min-h-7 rounded-full px-3 py-1 text-xs font-semibold transition ${
            dateFrom === sevenDaysAgoIso && dateTo === todayIso
              ? 'bg-[var(--brand-700)] text-white'
              : 'border border-[var(--border-subtle)] bg-[var(--bg-page)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
          }`}
        >
          7 Hari Terakhir ({last7PendingCount})
        </button>

        <button
          type="button"
          aria-pressed={dateFrom === todayIso && dateTo === todayIso}
          onClick={() => {
            setDateFrom(todayIso);
            setDateTo(todayIso);
          }}
          className={`min-h-7 rounded-full px-3 py-1 text-xs font-semibold transition ${
            dateFrom === todayIso && dateTo === todayIso
              ? 'bg-[var(--brand-700)] text-white'
              : 'border border-[var(--border-subtle)] bg-[var(--bg-page)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
          }`}
        >
          Hari Ini • {formatShortDateLabel(todayIso)} ({todayPendingCount})
        </button>

        {dateChips.map((chip) => {
          const active = dateFrom === chip.iso && dateTo === chip.iso;
          return (
            <button
              key={chip.iso}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setDateFrom(chip.iso);
                setDateTo(chip.iso);
              }}
              className={`min-h-7 rounded-full px-2.5 py-1 text-xs font-medium transition ${
                active
                  ? 'bg-[var(--ink-primary)] text-white font-semibold'
                  : 'border border-[var(--border-subtle)] bg-white text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              {chip.label} ({chip.count})
            </button>
          );
        })}

        <button
          type="button"
          aria-pressed={dateFrom === '' && dateTo === ''}
          onClick={() => {
            setDateFrom('');
            setDateTo('');
          }}
          className={`min-h-7 rounded-full px-3 py-1 text-xs font-medium transition ${
            dateFrom === '' && dateTo === ''
              ? 'bg-[var(--ink-primary)] text-white font-semibold'
              : 'border border-[var(--border-subtle)] bg-white text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)]'
          }`}
        >
          Semua Tanggal ({pendingCount})
        </button>
      </div>

      {selectableFilteredIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-white px-3.5 py-2.5">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--ink-primary)]">
            <input
              type="checkbox"
              checked={allFilteredSelected}
              onChange={toggleSelectAllFiltered}
              className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--brand-700)]"
            />
            <span>
              Pilih Semua yang Tampil ({selectableFilteredIds.length})
            </span>
          </label>

          {effectiveSelectedIds.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-[var(--ink-secondary)]">
                {effectiveSelectedIds.length} baris dipilih
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setSelectedDecisionNotes('');
                  setSelectedBatchDecision('APPROVE');
                }}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-[var(--brand-700)] px-3.5 py-1 text-xs font-bold text-white hover:bg-[var(--brand-600)] disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                ACC Terpilih ({effectiveSelectedIds.length})
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setSelectedDecisionNotes('');
                  setSelectedBatchDecision('REJECT');
                }}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-red-300 bg-white px-3.5 py-1 text-xs font-bold text-[var(--danger-600)] hover:bg-[var(--danger-50)] disabled:opacity-50"
              >
                <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                Tolak Terpilih ({effectiveSelectedIds.length})
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setSelectedIds([])}
                className="text-xs font-medium text-[var(--ink-muted)] hover:underline"
              >
                Batal Pilih
              </button>
            </div>
          ) : (
            <span className="text-[11px] text-[var(--ink-muted)]">
              Centang baris tertentu bila ingin ACC atau Tolak sebagian.
            </span>
          )}
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-[var(--danger-50)] p-3 text-sm font-medium text-[var(--danger-600)]"
        >
          {errorMsg}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-white p-10 text-center">
          <p className="text-sm font-semibold text-[var(--ink-primary)]">
            Tidak ada pengajuan di status ini.
          </p>
          <p className="mt-1 text-xs text-[var(--ink-secondary)]">
            Pengajuan baru akan muncul otomatis saat Anda import faktur pembelian atau mengajukan ubah HPP.
          </p>
        </div>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-labelledby={tableCaptionId}
          className="table-wrapper shadow-xs"
        >
          <table className="pricelist-table adaptive-mobile tabular-nums">
            <caption id={tableCaptionId} className="visually-hidden">
              Daftar pengajuan perubahan HPP yang menunggu persetujuan Administrator
            </caption>
            <thead>
              <tr>
                <th scope="col">Produk</th>
                <th scope="col">Sumber &amp; Faktur</th>
                <th scope="col">HPP Lama</th>
                <th scope="col">Nilai Satuan</th>
                <th scope="col">HPP Baru</th>
                <th scope="col">Selisih</th>
                <th scope="col">Status</th>
                <th scope="col" className="text-center">
                  Keputusan
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((req) => {
                const diff = req.hpp_baru - req.hpp_lama;
                const diffPct =
                  req.hpp_lama > 0 ? ((diff / req.hpp_lama) * 100).toFixed(1) : null;
                const nilaiSatuan = ceilRupiah(req.nilai_satuan_accurate ?? 0);
                const isMissingNilaiSatuan = req.hpp_lama > 0 && nilaiSatuan <= 0;
                const isBelowOrEqualNilaiSatuan = nilaiSatuan > 0 && req.hpp_baru <= nilaiSatuan;
                const isNewFromZero = req.hpp_lama <= 0 && req.hpp_baru > 0;

                return (
                  <tr key={req.id}>
                    <th scope="row">
                      <div className="flex items-start gap-2.5">
                        {req.status === 'PENDING' && (
                          <input
                            type="checkbox"
                            aria-label={`Pilih ${req.nama_produk ?? req.kode_barang ?? req.id} ${req.invoice_no ?? ''}`.trim()}
                            checked={effectiveSelectedSet.has(req.id)}
                            onChange={() => toggleSelectRow(req.id)}
                            className="mt-1 h-4 w-4 shrink-0 cursor-pointer rounded border-[var(--border-strong)] accent-[var(--brand-700)]"
                          />
                        )}
                        {canOpenProductModal ? (
                          <button
                            type="button"
                            onClick={() => openProductEditor(req)}
                            title="Klik untuk edit produk & isi HPP manual"
                            className="group flex flex-col items-start gap-0.5 text-left"
                          >
                            <span className="text-sm font-bold text-[var(--ink-primary)] group-hover:text-[var(--brand-700)] group-hover:underline">
                              {req.nama_produk ?? req.product_id}
                            </span>
                            <span className="text-xs text-[var(--ink-muted)]">
                              <span className="font-mono-code">{req.kode_barang}</span> •{' '}
                              {req.category_name ?? '-'}
                            </span>
                          </button>
                        ) : (
                          <div className="flex flex-col gap-0.5">
                            <span className="text-sm font-bold text-[var(--ink-primary)]">
                              {req.nama_produk ?? req.product_id}
                            </span>
                            <span className="text-xs text-[var(--ink-muted)]">
                              <span className="font-mono-code">{req.kode_barang}</span> •{' '}
                              {req.category_name ?? '-'}
                            </span>
                          </div>
                        )}
                      </div>
                    </th>
                    <td data-label="Sumber & Faktur" className="text-left whitespace-normal">
                      <div className="text-xs text-[var(--ink-primary)]">
                        <span className="font-semibold">{req.source}</span>
                        {req.invoice_no && (
                          <span className="ml-1.5 font-mono-code text-[var(--ink-secondary)]">
                            #{req.invoice_no}
                          </span>
                        )}
                      </div>
                      {(req.supplier_name || req.invoice_date) && (
                        <div className="text-[11px] text-[var(--ink-muted)]">
                          {req.supplier_name ?? '-'} {req.invoice_date ? `• ${req.invoice_date}` : ''}
                        </div>
                      )}
                      {req.notes && (
                        <div className="mt-0.5 text-[11px] italic text-[var(--ink-secondary)]">
                          {req.notes}
                        </div>
                      )}
                    </td>
                    <td data-label="HPP Lama" className="font-medium text-[var(--ink-secondary)]">
                      {formatUnitCost(req.hpp_lama)}
                    </td>
                    <td data-label="Nilai Satuan" className="font-medium text-slate-700">
                      {nilaiSatuan > 0 ? formatRupiah(nilaiSatuan) : '—'}
                    </td>
                    <td data-label="HPP Baru" className="font-bold text-[var(--ink-primary)]">
                      <div className="flex flex-col items-end gap-0.5">
                        <span>{formatUnitCost(req.hpp_baru)}</span>
                        {req.status === 'PENDING' && isUnitAnomalyNote(req.notes) && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                            Cek Satuan
                          </span>
                        )}
                        {req.status === 'PENDING' &&
                          !isUnitAnomalyNote(req.notes) &&
                          isMissingNilaiSatuan && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                              ⚠ Nilai Satuan Kosong
                            </span>
                          )}
                        {req.status === 'PENDING' &&
                          !isUnitAnomalyNote(req.notes) &&
                          !isMissingNilaiSatuan &&
                          isBelowOrEqualNilaiSatuan && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-800">
                              ⚠ ≤ Nilai Satuan
                            </span>
                          )}
                        {req.status === 'PENDING' &&
                          !isUnitAnomalyNote(req.notes) &&
                          !isMissingNilaiSatuan &&
                          !isBelowOrEqualNilaiSatuan &&
                          highestRisingIdByProduct.get(req.product_id) === req.id && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--brand-50)] px-2 py-0.5 text-[10px] font-bold text-[var(--brand-700)]">
                              <TrendingUp className="h-2.5 w-2.5" aria-hidden="true" />
                              Tertinggi
                            </span>
                          )}
                        {req.status === 'PENDING' &&
                          !isUnitAnomalyNote(req.notes) &&
                          !isBelowOrEqualNilaiSatuan &&
                          isNewFromZero && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-900">
                              Produk Baru
                            </span>
                          )}
                        {req.status === 'PENDING' &&
                          !isUnitAnomalyNote(req.notes) &&
                          !isMissingNilaiSatuan &&
                          !isBelowOrEqualNilaiSatuan &&
                          !isNewFromZero &&
                          highestRisingIdByProduct.get(req.product_id) !== req.id &&
                          req.hpp_baru > req.hpp_lama && (
                            <span className="text-[10px] font-medium text-[var(--ink-muted)]">
                              Di bawah kandidat tertinggi
                            </span>
                          )}
                        {req.status === 'PENDING' &&
                          !isUnitAnomalyNote(req.notes) &&
                          !isMissingNilaiSatuan &&
                          !isBelowOrEqualNilaiSatuan &&
                          !isNewFromZero &&
                          req.hpp_baru < req.hpp_lama && (
                            <span className="text-[10px] font-medium text-[var(--ink-muted)]">
                              Di bawah HPP Lama
                            </span>
                          )}
                        {req.status === 'PENDING' &&
                          !isUnitAnomalyNote(req.notes) &&
                          !isMissingNilaiSatuan &&
                          !isBelowOrEqualNilaiSatuan &&
                          !isNewFromZero &&
                          req.hpp_baru === req.hpp_lama && (
                            <span className="text-[10px] font-medium text-[var(--ink-muted)]">
                              Sama dengan HPP Lama
                            </span>
                          )}
                      </div>
                    </td>
                    <td data-label="Selisih">
                      <span
                        className={`font-bold ${
                          diff > 0
                            ? 'text-[var(--danger-600)]'
                            : diff < 0
                              ? 'text-[var(--brand-700)]'
                              : 'text-[var(--ink-muted)]'
                        }`}
                      >
                        {diff > 0 ? `+${formatNumber(diff)}` : formatNumber(diff)}
                        {diffPct !== null && ` (${diff > 0 ? '+' : ''}${diffPct}%)`}
                      </span>
                    </td>
                    <td data-label="Status">
                      {req.status === 'PENDING' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-900">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          Menunggu
                        </span>
                      ) : req.status === 'APPROVED' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--brand-50)] px-2.5 py-0.5 text-xs font-bold text-[var(--brand-700)]">
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          Disetujui
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--danger-50)] px-2.5 py-0.5 text-xs font-bold text-[var(--danger-600)]">
                          <XCircle className="h-3 w-3" aria-hidden="true" />
                          Ditolak
                        </span>
                      )}
                    </td>
                    <td data-label="Keputusan">
                      {req.status === 'PENDING' ? (
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setDecisionNotes('');
                              setPendingAction({ req, decision: 'APPROVE' });
                            }}
                            className="min-h-9 rounded-lg bg-[var(--brand-700)] px-3 py-1.5 text-xs font-bold text-white hover:bg-[var(--brand-600)]"
                          >
                            Setujui
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDecisionNotes('');
                              setPendingAction({ req, decision: 'REJECT' });
                            }}
                            className="min-h-9 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-bold text-[var(--danger-600)] hover:bg-[var(--danger-50)]"
                          >
                            Tolak
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-[var(--ink-muted)]">Selesai</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingAction)}
        size="lg"
        title={
          pendingAction?.decision === 'APPROVE'
            ? 'Setujui Perubahan HPP?'
            : 'Tolak Perubahan HPP?'
        }
        description={
          pendingAction
            ? `${pendingAction.req.nama_produk ?? ''} akan ${
                pendingAction.decision === 'APPROVE'
                  ? `diubah dari ${formatUnitCost(pendingAction.req.hpp_lama)} menjadi ${formatUnitCost(
                      pendingAction.req.hpp_baru
                    )} dan langsung memperbarui harga CRM & Sales.`
                  : 'tetap menggunakan HPP saat ini.'
              }`
            : ''
        }
        confirmLabel={pendingAction?.decision === 'APPROVE' ? 'Ya, Setujui & Terapkan' : 'Ya, Tolak'}
        tone={pendingAction?.decision === 'REJECT' ? 'danger' : 'primary'}
        busy={busy}
        onConfirm={() => void confirmDecision()}
        onCancel={() => {
          if (!busy) setPendingAction(null);
        }}
      >
        <div className="space-y-3">
          {pendingAction && (
            <ApprovalPreviewList
              items={[pendingAction.req]}
              actionKind={pendingAction.decision}
              onEditManual={
                canOpenProductModal
                  ? (req) => {
                      setPendingAction(null);
                      openProductEditor(req);
                    }
                  : undefined
              }
            />
          )}
          <div>
            <label htmlFor={notesId} className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
              Catatan Keputusan (Opsional)
            </label>
            <input
              id={notesId}
              type="text"
              value={decisionNotes}
              onChange={(e) => setDecisionNotes(e.target.value)}
              placeholder="Contoh: Sesuai faktur pembelian supplier"
              className="min-h-11 w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-sm"
            />
          </div>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmBatchOpen}
        size="lg"
        title={`ACC HPP Tertinggi (${risingProductCount} Produk)?`}
        description={`Berlaku untuk periode ${dateScopeLabel}. Hanya produk existing (HPP Lama > 0) yang memiliki Nilai Satuan > 0 serta HPP Baru lebih tinggi dari HPP Lama dan Nilai Satuan yang akan disetujui (produk baru Rp 0 dipisah ke ACC Produk Baru).`}
        confirmLabel="Ya, ACC Semua Tertinggi"
        tone="primary"
        busy={busy}
        onCancel={() => setConfirmBatchOpen(false)}
        onConfirm={() => {
          void (async () => {
            setBusy(true);
            setErrorMsg(null);
            try {
              const count = await approveAllHighestHppRequests({ dateFrom, dateTo });
              setConfirmBatchOpen(false);
              await onDecided(
                `${count} produk disetujui memakai HPP tertinggi (${dateScopeLabel}).`
              );
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : 'Gagal menyetujui batch HPP.');
            } finally {
              setBusy(false);
            }
          })();
        }}
      >
        <ApprovalPreviewList
          items={highestRisingCandidates}
          actionKind="APPROVE"
          onEditManual={
            canOpenProductModal
              ? (req) => {
                  setConfirmBatchOpen(false);
                  openProductEditor(req);
                }
              : undefined
          }
        />
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmNewProductsOpen}
        size="lg"
        title={`ACC Produk Baru (${newProductCount} Produk)?`}
        description={`Berlaku untuk periode ${dateScopeLabel}. Khusus produk baru dengan HPP Lama Rp 0 (memakai nilai faktur tertinggi bila ada > 1 faktur, dan melewati baris yang ≤ Nilai Satuan bila ada).`}
        confirmLabel="Ya, ACC Produk Baru"
        tone="primary"
        busy={busy}
        onCancel={() => setConfirmNewProductsOpen(false)}
        onConfirm={() => {
          void (async () => {
            setBusy(true);
            setErrorMsg(null);
            try {
              const count = await approveAllNewProductsHppRequests({ dateFrom, dateTo });
              setConfirmNewProductsOpen(false);
              await onDecided(`${count} produk baru disetujui (${dateScopeLabel}).`);
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : 'Gagal menyetujui produk baru.');
            } finally {
              setBusy(false);
            }
          })();
        }}
      >
        <ApprovalPreviewList
          items={newProductCandidates}
          actionKind="APPROVE"
          onEditManual={
            canOpenProductModal
              ? (req) => {
                  setConfirmNewProductsOpen(false);
                  openProductEditor(req);
                }
              : undefined
          }
        />
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmRejectLowerOpen}
        size="lg"
        title={`Tolak ${lowerPendingCount} Pengajuan di Bawah HPP Lama?`}
        description={`Berlaku untuk periode ${dateScopeLabel}. Seluruh pengajuan dalam periode tersebut dengan HPP Baru lebih rendah atau sama dengan HPP Lama akan ditolak otomatis tanpa mengubah harga jual aktif.`}
        confirmLabel="Ya, Tolak yang Lebih Rendah"
        tone="danger"
        busy={busy}
        onCancel={() => setConfirmRejectLowerOpen(false)}
        onConfirm={() => {
          void (async () => {
            setBusy(true);
            setErrorMsg(null);
            try {
              const count = await rejectAllLowerHppRequests({ dateFrom, dateTo });
              setConfirmRejectLowerOpen(false);
              await onDecided(`${count} pengajuan di bawah HPP Lama ditolak (${dateScopeLabel}).`);
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : 'Gagal menolak batch HPP rendah.');
            } finally {
              setBusy(false);
            }
          })();
        }}
      >
        <ApprovalPreviewList
          items={lowerRejectCandidates}
          actionKind="REJECT"
          onEditManual={
            canOpenProductModal
              ? (req) => {
                  setConfirmRejectLowerOpen(false);
                  openProductEditor(req);
                }
              : undefined
          }
        />
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmApproveLowerOpen}
        size="lg"
        title={`ACC di Bawah HPP Lama (${lowerOnlyProductCount} Produk)?`}
        description={`Berlaku untuk periode ${dateScopeLabel}. Seluruh produk dengan nilai tertinggi di bawah/sama dengan HPP Lama namun tetap lebih tinggi dari Nilai Satuan Accurate akan disetujui (HPP produk turun mengikuti faktur tertinggi yang aman > Nilai Satuan). Baris yang ≤ Nilai Satuan atau [CEK SATUAN] ditahan otomatis.`}
        confirmLabel="Ya, ACC di Bawah HPP Lama"
        tone="primary"
        busy={busy}
        onCancel={() => setConfirmApproveLowerOpen(false)}
        onConfirm={() => {
          void (async () => {
            setBusy(true);
            setErrorMsg(null);
            try {
              const count = await approveAllLowerHppRequests({ dateFrom, dateTo });
              setConfirmApproveLowerOpen(false);
              await onDecided(`${count} produk di bawah HPP Lama disetujui (${dateScopeLabel}).`);
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : 'Gagal menyetujui batch HPP rendah.');
            } finally {
              setBusy(false);
            }
          })();
        }}
      >
        <ApprovalPreviewList
          items={lowerSafeCandidates}
          actionKind="APPROVE"
          onEditManual={
            canOpenProductModal
              ? (req) => {
                  setConfirmApproveLowerOpen(false);
                  openProductEditor(req);
                }
              : undefined
          }
        />
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(selectedBatchDecision)}
        size="lg"
        title={
          selectedBatchDecision === 'APPROVE'
            ? `ACC ${effectiveSelectedIds.length} Pengajuan Terpilih?`
            : `Tolak ${effectiveSelectedIds.length} Pengajuan Terpilih?`
        }
        description={
          selectedBatchDecision === 'APPROVE'
            ? 'Semua pengajuan yang Anda centang akan disetujui (jika dalam 1 produk tercentang beberapa faktur, sistem otomatis mengambil nilai tertinggi di antara yang dipilih dan menutup duplikatnya).'
            : 'Semua pengajuan yang Anda centang akan ditolak tanpa mengubah HPP & pricelist aktif.'
        }
        confirmLabel={
          selectedBatchDecision === 'APPROVE' ? 'Ya, ACC Terpilih' : 'Ya, Tolak Terpilih'
        }
        tone={selectedBatchDecision === 'REJECT' ? 'danger' : 'primary'}
        busy={busy}
        onCancel={() => {
          if (!busy) setSelectedBatchDecision(null);
        }}
        onConfirm={() => {
          if (!selectedBatchDecision) return;
          void (async () => {
            setBusy(true);
            setErrorMsg(null);
            try {
              const count = await decideSelectedHppRequests(
                effectiveSelectedIds,
                selectedBatchDecision,
                selectedDecisionNotes.trim() || undefined
              );
              const label =
                selectedBatchDecision === 'APPROVE'
                  ? `${count} produk dari pilihan tercentang disetujui.`
                  : `${count} pengajuan terpilih ditolak.`;
              setSelectedBatchDecision(null);
              setSelectedDecisionNotes('');
              setSelectedIds([]);
              await onDecided(label);
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : 'Gagal memproses pilihan terpilih.');
            } finally {
              setBusy(false);
            }
          })();
        }}
      >
        <div className="space-y-3">
          {selectedBatchDecision && (
            <ApprovalPreviewList
              items={selectedPreviewCandidates}
              actionKind={selectedBatchDecision}
              onEditManual={
                canOpenProductModal
                  ? (req) => {
                      setSelectedBatchDecision(null);
                      openProductEditor(req);
                    }
                  : undefined
              }
            />
          )}
          <div>
            <label
              htmlFor={selectedNotesId}
              className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]"
            >
              Catatan Keputusan (Opsional)
            </label>
            <input
              id={selectedNotesId}
              type="text"
              value={selectedDecisionNotes}
              onChange={(e) => setSelectedDecisionNotes(e.target.value)}
              placeholder="Contoh: Penyesuaian harga supplier terbaru"
              className="min-h-11 w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-sm"
            />
          </div>
        </div>
      </ConfirmDialog>

      <ProductEditModal
        open={Boolean(editingTarget)}
        mode="edit"
        product={editingTarget?.product ?? null}
        categories={categories ?? []}
        approvalContext={editingTarget?.context ?? null}
        onClose={() => setEditingTarget(null)}
        onSaved={async (msg) => {
          setEditingTarget(null);
          await (onProductSaved ? onProductSaved(msg) : onDecided(msg));
        }}
      />
    </section>
  );
}
