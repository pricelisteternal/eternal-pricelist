import { useId, useMemo, useState } from 'react';
import { CheckCircle2, Clock, RefreshCw, Search, TrendingUp, XCircle } from 'lucide-react';
import type { HppChangeRequest, HppRequestStatus } from '../types/pricing';
import {
  approveAllHighestHppRequests,
  decideHppChangeRequest,
} from '../services/pricelistService';
import { formatNumber, formatUnitCost } from '../utils/pricing';
import { ConfirmDialog } from './ConfirmDialog';

function isUnitAnomalyNote(notes: string | null | undefined): boolean {
  return Boolean(notes && notes.includes('[CEK SATUAN'));
}

interface AdminApprovalQueueProps {
  requests: HppChangeRequest[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onDecided: (message: string) => Promise<void>;
}

export function AdminApprovalQueue({
  requests,
  loading,
  onRefresh,
  onDecided,
}: AdminApprovalQueueProps) {
  const [statusFilter, setStatusFilter] = useState<'ALL' | HppRequestStatus>('PENDING');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyAnomaly, setOnlyAnomaly] = useState(false);
  const [pendingAction, setPendingAction] = useState<{
    req: HppChangeRequest;
    decision: 'APPROVE' | 'REJECT';
  } | null>(null);
  const [decisionNotes, setDecisionNotes] = useState('');
  const [confirmBatchOpen, setConfirmBatchOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const notesId = useId();
  const tableCaptionId = useId();

  const { maxPendingByProduct, highestIdByProduct, pendingProductCount } = useMemo(() => {
    const maxMap = new Map<string, number>();
    const winnerIdMap = new Map<string, string>();
    const hasNormalByProduct = new Set<string>();
    for (const r of requests) {
      if (r.status === 'PENDING' && !isUnitAnomalyNote(r.notes)) {
        hasNormalByProduct.add(r.product_id);
      }
    }
    for (const r of requests) {
      if (r.status !== 'PENDING') continue;
      if (hasNormalByProduct.has(r.product_id) && isUnitAnomalyNote(r.notes)) continue;
      const prevMax = maxMap.get(r.product_id) ?? -1;
      if (r.hpp_baru > prevMax) {
        maxMap.set(r.product_id, r.hpp_baru);
        winnerIdMap.set(r.product_id, r.id);
      }
    }
    return {
      maxPendingByProduct: maxMap,
      highestIdByProduct: winnerIdMap,
      pendingProductCount: maxMap.size,
    };
  }, [requests]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = requests.filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (onlyAnomaly && !isUnitAnomalyNote(r.notes)) return false;
      if (q) {
        const hay = `${r.kode_barang ?? ''} ${r.nama_produk ?? ''} ${r.category_name ?? ''} ${r.invoice_no ?? ''} ${r.supplier_name ?? ''} ${r.notes ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (statusFilter === 'PENDING') {
      list.sort((a, b) => {
        const nameCmp = (a.nama_produk ?? a.product_id).localeCompare(
          b.nama_produk ?? b.product_id
        );
        if (nameCmp !== 0) return nameCmp;
        return b.hpp_baru - a.hpp_baru;
      });
    }
    return list;
  }, [requests, statusFilter, onlyAnomaly, searchQuery]);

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
          {pendingProductCount > 0 && (
            <button
              type="button"
              disabled={loading || busy}
              onClick={() => setConfirmBatchOpen(true)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[var(--brand-700)] px-4 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-[var(--brand-600)] disabled:opacity-50"
            >
              <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
              ACC Semua Tertinggi ({pendingProductCount} Produk)
            </button>
          )}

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

      <div className="flex flex-wrap items-center justify-between gap-2">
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

        <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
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

                return (
                  <tr key={req.id}>
                    <th scope="row">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-sm font-bold text-[var(--ink-primary)]">
                          {req.nama_produk ?? req.product_id}
                        </span>
                        <span className="text-xs text-[var(--ink-muted)]">
                          <span className="font-mono-code">{req.kode_barang}</span> •{' '}
                          {req.category_name ?? '-'}
                        </span>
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
                    <td data-label="HPP Baru" className="font-bold text-[var(--ink-primary)]">
                      <div className="flex flex-col items-end gap-0.5">
                        <span>{formatUnitCost(req.hpp_baru)}</span>
                        {req.status === 'PENDING' && isUnitAnomalyNote(req.notes) && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                            Cek Satuan
                          </span>
                        )}
                        {req.status === 'PENDING' && highestIdByProduct.get(req.product_id) === req.id && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--brand-50)] px-2 py-0.5 text-[10px] font-bold text-[var(--brand-700)]">
                            <TrendingUp className="h-2.5 w-2.5" aria-hidden="true" />
                            Tertinggi
                          </span>
                        )}
                        {req.status === 'PENDING' &&
                          !isUnitAnomalyNote(req.notes) &&
                          highestIdByProduct.get(req.product_id) !== req.id &&
                          (maxPendingByProduct.get(req.product_id) ?? 0) > req.hpp_baru && (
                            <span className="text-[10px] font-medium text-[var(--ink-muted)]">
                              Di bawah tertinggi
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
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmBatchOpen}
        title={`ACC HPP Tertinggi (${pendingProductCount} Produk)?`}
        description="Sistem akan memilih harga tertinggi per produk yang valid per Pcs (anomali [CEK SATUAN] dilewati otomatis bila ada kandidat wajar), langsung memperbarui Master HPP, dan menutup opsi yang lebih rendah pada produk yang sama."
        confirmLabel="Ya, ACC Semua Tertinggi"
        tone="primary"
        busy={busy}
        onCancel={() => setConfirmBatchOpen(false)}
        onConfirm={() => {
          void (async () => {
            setBusy(true);
            setErrorMsg(null);
            try {
              const count = await approveAllHighestHppRequests();
              setConfirmBatchOpen(false);
              await onDecided(`${count} produk disetujui memakai HPP tertinggi.`);
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : 'Gagal menyetujui batch HPP.');
            } finally {
              setBusy(false);
            }
          })();
        }}
      />
    </section>
  );
}
