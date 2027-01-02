import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  CheckCircle2,
  Download,
  Lock,
  PackageCheck,
  RefreshCw,
  Search,
  Settings2,
  ShoppingCart,
  Sliders,
  Sparkles,
  Unlock,
  Warehouse,
  X,
} from 'lucide-react';
import type {
  BufferMode,
  MinStockBasis,
  ProductStockProfile,
  PurchasingSettings,
  PurchasingStockWorkspace,
  StockApplyMode,
  StockMoveType,
} from '../types/pricing';
import {
  applyRecommendedStockMovements,
  saveProductStockSetting,
  savePurchasingSettings,
  syncAccurateStockAnalytics,
  syncAccurateWarehouseStocks,
} from '../services/pricelistService';
import { formatNumber, formatRupiah } from '../utils/pricing';
import {
  MOVE_TYPE_META,
  ORDERED_MOVE_TYPES,
  analyzeStockProfile,
  computeFormulaRecommendation,
  type FormulaRecommendation,
  type StockStatusAnalysis,
} from '../utils/purchasing';

export type PurchasingPanelMode =
  | 'stock_monitor'
  | 'stock_transfer'
  | 'stock_setting'
  | 'stock_analytics'
  | 'stock_report';

interface AdminPurchasingPanelProps {
  mode: PurchasingPanelMode;
  workspace: PurchasingStockWorkspace | null;
  loading?: boolean;
  onRefresh: () => Promise<void> | void;
  onUpdated: (message: string) => Promise<void> | void;
  onNavigateTab?: (tab: PurchasingPanelMode) => void;
}

type MonitorFilter = 'ALL' | 'BUY' | 'TRANSFER' | 'NEGATIVE' | 'SAFE' | 'UNMONITORED';
type TransferDirectionFilter = 'ALL' | 'SMG_TO_JOG' | 'JOG_TO_SMG';
type ReportFilter = 'ALL' | 'BUY' | 'TRANSFER' | 'NEGATIVE' | 'DEAD_STOCK';

interface AnalyzedStockRow {
  item: ProductStockProfile;
  analysis: StockStatusAnalysis;
  formulaRec: FormulaRecommendation;
}

function parseDigits(raw: string): number {
  const clean = raw.replace(/\D+/g, '');
  if (!clean) return 0;
  const parsed = Number.parseInt(clean, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function formatDotInput(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '0';
  return formatNumber(Math.round(val));
}

function formatDateTimeShort(iso: string | null): string {
  if (!iso) return 'Belum pernah';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatShortDate(iso: string | null): string {
  if (!iso) return '-';
  const clean = iso.slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  return `${parts[2]}/${parts[1]}/${parts[0].slice(2)}`;
}

function matchesLiveSearch(item: ProductStockProfile, rawQuery: string): { matched: boolean; score: number } {
  const q = rawQuery.trim().replace(/\s+/g, ' ').toUpperCase();
  if (!q) return { matched: true, score: 0 };

  const kode = item.kode_barang.trim().toUpperCase();
  const nama = item.nama_produk.trim().replace(/\s+/g, ' ').toUpperCase();
  const cat = item.category_name.trim().toUpperCase();
  const sup = (item.best_supplier_name ?? '').trim().toUpperCase();
  const bag = `${kode} ${nama} ${cat} ${sup}`;
  const tokens = q.split(/\s+/).filter(Boolean);

  for (const tok of tokens) {
    if (!bag.includes(tok)) return { matched: false, score: 0 };
  }

  let score = 1;
  if (kode === q || nama === q) score = 4;
  else if (nama.startsWith(q)) score = 3;
  else if (nama.includes(q) || kode.startsWith(q)) score = 2;
  return { matched: true, score };
}

function ActionBadge({ analysis }: { analysis: StockStatusAnalysis }) {
  if (analysis.action === 'BUY') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-[var(--danger-50)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--danger-600)]">
        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
        {analysis.label}
      </span>
    );
  }
  if (analysis.action === 'TRANSFER') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-[var(--warn-50)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--warn-700)]">
        <ArrowLeftRight className="h-3 w-3 shrink-0" aria-hidden="true" />
        {analysis.label}
      </span>
    );
  }
  if (analysis.action === 'SAFE') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-[var(--brand-700)]">
        <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
        {analysis.label}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
      {analysis.label}
    </span>
  );
}

/**
 * Multi-mode workspace for Purchasing & Multi-Warehouse Stock Monitoring,
 * Inter-Warehouse Transfers, Minimum Thresholds, 3/6/12-Month Accurate Movement Analytics,
 * and Stock Reports + Excel export.
 */
export function AdminPurchasingPanel({
  mode,
  workspace,
  loading = false,
  onRefresh,
  onUpdated,
  onNavigateTab,
}: AdminPurchasingPanelProps) {
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [catFilter, setCatFilter] = useState<string>('ALL');
  const [monitorFilter, setMonitorFilter] = useState<MonitorFilter>('ALL');
  const [transferDirFilter, setTransferDirFilter] = useState<TransferDirectionFilter>('ALL');
  const [moveFilter, setMoveFilter] = useState<'ALL' | StockMoveType>('ALL');
  const [reportFilter, setReportFilter] = useState<ReportFilter>('ALL');

  const [syncStockBusy, setSyncStockBusy] = useState(false);
  const [analyticsBusy, setAnalyticsBusy] = useState(false);
  const [analyticsProgress, setAnalyticsProgress] = useState<string | null>(null);
  const [applyAllBusy, setApplyAllBusy] = useState(false);
  const [applyingRowId, setApplyingRowId] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Formula settings state (synced from workspace.settings)
  const [formulaDraft, setFormulaDraft] = useState<PurchasingSettings | null>(null);
  const [savingFormula, setSavingFormula] = useState(false);

  // Modal edit state for Min Stok & Move Type
  const [editingItem, setEditingItem] = useState<AnalyzedStockRow | null>(null);
  const [editMoveType, setEditMoveType] = useState<StockMoveType>('UNSET');
  const [editJogjaMin, setEditJogjaMin] = useState<number>(0);
  const [editSmgMin, setEditSmgMin] = useState<number>(0);
  const [editLockedManual, setEditLockedManual] = useState<boolean>(true);
  const [savingItem, setSavingItem] = useState(false);

  const searchInputId = useId();
  const editDialogRef = useRef<HTMLDialogElement>(null);
  const editDialogTitleId = useId();
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (workspace?.settings) {
      setFormulaDraft(workspace.settings);
    }
  }, [workspace?.settings]);

  useEffect(() => {
    const el = editDialogRef.current;
    if (!el) return;
    if (editingItem && !el.open) {
      if (typeof el.showModal === 'function') el.showModal();
      else el.setAttribute('open', '');
    } else if (!editingItem && el.open) {
      if (typeof el.close === 'function') el.close();
      else el.removeAttribute('open');
    }
  }, [editingItem]);

  useEffect(() => {
    const el = editDialogRef.current;
    if (!el) return;
    const handleClose = () => {
      el.returnValue = '';
      setEditingItem(null);
    };
    el.addEventListener('close', handleClose);
    return () => el.removeEventListener('close', handleClose);
  }, []);

  const canManage = Boolean(workspace?.can_manage_stock);
  const canViewSuppliers = Boolean(workspace?.can_view_supplier_prices);
  const activeSettings: PurchasingSettings = formulaDraft ?? workspace?.settings ?? {
    analysis_months: 6,
    super_fast_monthly_min: 70000,
    fast_monthly_min: 30000,
    medium_monthly_min: 20000,
    slow_rutin_min_months: 4,
    dead_stock_days: 90,
    target_buffer_days: 15,
    buffer_mode: 'TIERED',
    min_stock_basis: 'MAX_AVG_LAST',
    apply_mode: 'OPTIONAL',
    last_stock_sync_at: null,
    last_analytics_sync_at: null,
  };

  const analyzedRows = useMemo<AnalyzedStockRow[]>(() => {
    if (!workspace) return [];
    return workspace.items.map((item) => ({
      item,
      analysis: analyzeStockProfile(item),
      formulaRec: computeFormulaRecommendation(item, activeSettings),
    }));
  }, [workspace, activeSettings]);

  const counts = useMemo(() => {
    let buy = 0;
    let transfer = 0;
    let negative = 0;
    let safe = 0;
    let unmonitored = 0;
    let dead = 0;
    let transferSmgToJog = 0;
    let transferJogToSmg = 0;
    let diffUnlockedRecCount = 0;
    let totalJogjaStock = 0;
    let totalSmgStock = 0;
    let totalTransitStock = 0;

    for (const row of analyzedRows) {
      totalJogjaStock += row.item.jogja_stock;
      totalSmgStock += row.item.semarang_stock;
      totalTransitStock += row.item.transit_stock;

      if (row.analysis.hasNegativeStock) negative += 1;

      if (row.analysis.action === 'BUY') buy += 1;
      else if (row.analysis.action === 'TRANSFER') {
        transfer += 1;
        if (row.analysis.transferFrom === 'Gudang Semarang') transferSmgToJog += 1;
        else transferJogToSmg += 1;
      } else if (row.analysis.action === 'SAFE') safe += 1;
      else unmonitored += 1;

      if (row.item.move_type === 'DEAD_STOCK') dead += 1;

      if (
        !row.item.locked_manual &&
        row.item.analytics_synced_at &&
        (row.item.move_type !== row.formulaRec.moveType ||
          row.item.jogja_min_stock !== row.formulaRec.jogjaMin ||
          row.item.semarang_min_stock !== row.formulaRec.semarangMin)
      ) {
        diffUnlockedRecCount += 1;
      }
    }

    return {
      total: analyzedRows.length,
      monitored: buy + transfer + safe,
      buy,
      transfer,
      negative,
      safe,
      unmonitored,
      dead,
      transferSmgToJog,
      transferJogToSmg,
      diffUnlockedRecCount,
      totalJogjaStock,
      totalSmgStock,
      totalTransitStock,
    };
  }, [analyzedRows]);

  const liveSuggestions = useMemo(() => {
    const q = query.trim();
    if (!q) return [];
    const scored: Array<{ row: AnalyzedStockRow; score: number }> = [];
    for (const row of analyzedRows) {
      if (catFilter !== 'ALL' && row.item.category_id !== catFilter) continue;
      const m = matchesLiveSearch(row.item, q);
      if (m.matched) scored.push({ row, score: m.score });
    }
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.row.item.nama_produk.localeCompare(b.row.item.nama_produk);
    });
    return scored.slice(0, 8).map((s) => s.row);
  }, [analyzedRows, query, catFilter]);

  const filteredRows = useMemo(() => {
    const hasQ = query.trim().length > 0;
    const list: Array<{ row: AnalyzedStockRow; score: number }> = [];

    for (const row of analyzedRows) {
      if (catFilter !== 'ALL' && row.item.category_id !== catFilter) continue;

      if (mode === 'stock_monitor') {
        if (monitorFilter === 'BUY' && row.analysis.action !== 'BUY') continue;
        if (monitorFilter === 'TRANSFER' && row.analysis.action !== 'TRANSFER') continue;
        if (monitorFilter === 'NEGATIVE' && !row.analysis.hasNegativeStock) continue;
        if (monitorFilter === 'SAFE' && row.analysis.action !== 'SAFE') continue;
        if (monitorFilter === 'UNMONITORED' && row.analysis.action !== 'UNMONITORED') continue;
      } else if (mode === 'stock_transfer') {
        if (row.analysis.action !== 'TRANSFER') continue;
        if (
          transferDirFilter === 'SMG_TO_JOG' &&
          row.analysis.transferFrom !== 'Gudang Semarang'
        ) {
          continue;
        }
        if (
          transferDirFilter === 'JOG_TO_SMG' &&
          row.analysis.transferFrom !== 'Gudang Yogyakarta'
        ) {
          continue;
        }
      } else if (mode === 'stock_report') {
        if (reportFilter === 'BUY' && row.analysis.action !== 'BUY') continue;
        if (reportFilter === 'TRANSFER' && row.analysis.action !== 'TRANSFER') continue;
        if (reportFilter === 'NEGATIVE' && !row.analysis.hasNegativeStock) continue;
        if (reportFilter === 'DEAD_STOCK' && row.item.move_type !== 'DEAD_STOCK') continue;
      }

      if (moveFilter !== 'ALL') {
        if (mode === 'stock_analytics') {
          if (moveFilter === 'UNSET') {
            if (row.item.move_type !== 'UNSET') continue;
          } else {
            const effMove =
              row.item.move_type !== 'UNSET' ? row.item.move_type : row.formulaRec.moveType;
            if (effMove !== moveFilter) continue;
          }
        } else if (row.item.move_type !== moveFilter) {
          continue;
        }
      }

      const m = matchesLiveSearch(row.item, query);
      if (!m.matched) continue;
      list.push({ row, score: m.score });
    }

    list.sort((a, b) => {
      if (hasQ && b.score !== a.score) return b.score - a.score;

      if (mode === 'stock_monitor') {
        const rank = (k: string) => (k === 'BUY' ? 0 : k === 'TRANSFER' ? 1 : k === 'SAFE' ? 2 : 3);
        const rCmp = rank(a.row.analysis.action) - rank(b.row.analysis.action);
        if (rCmp !== 0) return rCmp;
      } else if (mode === 'stock_analytics') {
        if (b.row.item.avg_monthly_out !== a.row.item.avg_monthly_out) {
          return b.row.item.avg_monthly_out - a.row.item.avg_monthly_out;
        }
      } else if (mode === 'stock_transfer') {
        if (b.row.analysis.transferQty !== a.row.analysis.transferQty) {
          return b.row.analysis.transferQty - a.row.analysis.transferQty;
        }
      }

      return a.row.item.nama_produk.localeCompare(b.row.item.nama_produk);
    });

    return list.map((x) => x.row);
  }, [
    analyzedRows,
    catFilter,
    mode,
    monitorFilter,
    transferDirFilter,
    moveFilter,
    reportFilter,
    query,
  ]);

  const categorySummary = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        name: string;
        count: number;
        jogjaStock: number;
        smgStock: number;
        totalStock: number;
        buyCount: number;
        transferCount: number;
        deadCount: number;
      }
    >();

    for (const row of analyzedRows) {
      const id = row.item.category_id;
      const prev = map.get(id) ?? {
        id,
        name: row.item.category_name,
        count: 0,
        jogjaStock: 0,
        smgStock: 0,
        totalStock: 0,
        buyCount: 0,
        transferCount: 0,
        deadCount: 0,
      };
      prev.count += 1;
      prev.jogjaStock += row.item.jogja_stock;
      prev.smgStock += row.item.semarang_stock;
      prev.totalStock += row.item.total_stock;
      if (row.analysis.action === 'BUY') prev.buyCount += 1;
      if (row.analysis.action === 'TRANSFER') prev.transferCount += 1;
      if (row.item.move_type === 'DEAD_STOCK') prev.deadCount += 1;
      map.set(id, prev);
    }

    return Array.from(map.values()).sort((a, b) => b.totalStock - a.totalStock);
  }, [analyzedRows]);

  function openEditModal(row: AnalyzedStockRow) {
    if (!canManage) return;
    setEditingItem(row);
    setEditMoveType(row.item.move_type);
    setEditJogjaMin(row.item.jogja_min_stock);
    setEditSmgMin(row.item.semarang_min_stock);
    setEditLockedManual(true);
    setErrorMsg(null);
  }

  async function handleSaveEditModal(e: React.FormEvent) {
    e.preventDefault();
    if (!editingItem || !canManage) return;
    setSavingItem(true);
    setErrorMsg(null);
    try {
      await saveProductStockSetting({
        product_id: editingItem.item.product_id,
        move_type: editMoveType,
        jogja_min_stock: editJogjaMin,
        semarang_min_stock: editSmgMin,
        locked_manual: editLockedManual,
      });
      const savedName = editingItem.item.nama_produk;
      setEditingItem(null);
      await onUpdated(`Pengaturan stok ${savedName} disimpan.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan stok.');
    } finally {
      setSavingItem(false);
    }
  }

  async function handleSyncWarehouseStocks() {
    if (!canManage) return;
    setSyncStockBusy(true);
    setErrorMsg(null);
    try {
      const res = await syncAccurateWarehouseStocks();
      await onUpdated(
        `Stok Accurate (${res.dbName}) berhasil ditarik: ${formatNumber(res.upsertedCount)} produk diperbarui.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal sinkron stok gudang Accurate.');
    } finally {
      setSyncStockBusy(false);
    }
  }

  async function handleSyncStockAnalytics() {
    if (!canManage) return;
    setAnalyticsBusy(true);
    setAnalyticsProgress(`Menyiapkan tarikan ${activeSettings.analysis_months} bulan...`);
    setErrorMsg(null);
    try {
      const res = await syncAccurateStockAnalytics(activeSettings.analysis_months, (label) =>
        setAnalyticsProgress(label)
      );
      await onUpdated(
        `Analisa pergerakan ${res.months} bulan selesai (${formatNumber(res.processedCount)} produk dihitung).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menarik analisa pergerakan stok.');
    } finally {
      setAnalyticsBusy(false);
      setAnalyticsProgress(null);
    }
  }

  async function handleSaveFormula(e: React.FormEvent) {
    e.preventDefault();
    if (!canManage) return;
    setSavingFormula(true);
    setErrorMsg(null);
    try {
      await savePurchasingSettings({
        analysis_months: activeSettings.analysis_months,
        super_fast_monthly_min: activeSettings.super_fast_monthly_min,
        fast_monthly_min: activeSettings.fast_monthly_min,
        medium_monthly_min: activeSettings.medium_monthly_min,
        slow_rutin_min_months: activeSettings.slow_rutin_min_months,
        dead_stock_days: activeSettings.dead_stock_days,
        target_buffer_days: activeSettings.target_buffer_days,
        buffer_mode: activeSettings.buffer_mode ?? 'TIERED',
        min_stock_basis: activeSettings.min_stock_basis,
        apply_mode: activeSettings.apply_mode,
      });
      await onUpdated('Rumus & ambang klasifikasi 7 tier pergerakan berhasil disimpan.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan rumus analisa.');
    } finally {
      setSavingFormula(false);
    }
  }

  async function handleApplyOneRecommendation(row: AnalyzedStockRow) {
    if (!canManage) return;
    setApplyingRowId(row.item.product_id);
    setErrorMsg(null);
    try {
      await saveProductStockSetting({
        product_id: row.item.product_id,
        move_type: row.formulaRec.moveType,
        jogja_min_stock: row.formulaRec.jogjaMin,
        semarang_min_stock: row.formulaRec.semarangMin,
        locked_manual: false,
      });
      await onUpdated(`Hitungan Accurate diterapkan ke ${row.item.nama_produk}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menerapkan rekomendasi.');
    } finally {
      setApplyingRowId(null);
    }
  }

  async function handleApplyAllRecommendations() {
    if (!canManage) return;
    setApplyAllBusy(true);
    setErrorMsg(null);
    try {
      // Save formula first if dirty so backend RPC uses exact thresholds
      await savePurchasingSettings({
        analysis_months: activeSettings.analysis_months,
        super_fast_monthly_min: activeSettings.super_fast_monthly_min,
        fast_monthly_min: activeSettings.fast_monthly_min,
        medium_monthly_min: activeSettings.medium_monthly_min,
        slow_rutin_min_months: activeSettings.slow_rutin_min_months,
        dead_stock_days: activeSettings.dead_stock_days,
        target_buffer_days: activeSettings.target_buffer_days,
        buffer_mode: activeSettings.buffer_mode ?? 'TIERED',
        min_stock_basis: activeSettings.min_stock_basis,
        apply_mode: activeSettings.apply_mode,
      });
      const updatedCount = await applyRecommendedStockMovements(null);
      await onUpdated(
        `${formatNumber(updatedCount)} barang berhasil diperbarui mengikuti hitungan Accurate (barang terkunci tetap aman).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menerapkan rekomendasi massal.');
    } finally {
      setApplyAllBusy(false);
    }
  }

  async function handleExportExcel() {
    setExportBusy(true);
    setErrorMsg(null);
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();

      const catRows = categorySummary.map((c) => ({
        Kategori: c.name,
        'Jumlah Barang': c.count,
        'Stok Jogja (Pcs)': c.jogjaStock,
        'Stok Semarang (Pcs)': c.smgStock,
        'Total Stok (Pcs)': c.totalStock,
        'Perlu Beli': c.buyCount,
        'Bisa Transfer': c.transferCount,
        'Dead Stock': c.deadCount,
      }));
      const wsCat = XLSX.utils.json_to_sheet(catRows);
      XLSX.utils.book_append_sheet(wb, wsCat, 'Ringkasan Kategori');

      const detailRows = filteredRows.map(({ item, analysis }) => ({
        Kode: item.kode_barang,
        'Nama Barang': item.nama_produk,
        Kategori: item.category_name,
        Pergerakan: MOVE_TYPE_META[item.move_type].label,
        'Kunci Manual': item.locked_manual ? 'Ya' : 'Tidak',
        'Stok Jogja': item.jogja_stock,
        'Min Jogja': item.jogja_min_stock,
        'Stok Semarang': item.semarang_stock,
        'Min Semarang': item.semarang_min_stock,
        'Total Stok': item.total_stock,
        'Dapat Dijual': item.available_to_sell,
        'Rata2 Jual/Bln': item.avg_monthly_out,
        'Jual Bln Terakhir': item.last_month_out,
        'Acuan MAX(Rata2; Terakhir)': item.max_avg_or_last_out,
        Status: analysis.label,
        'Stok Minus?': analysis.negativeNote ?? '-',
        'Rekomendasi Beli (Pcs)': analysis.suggestedBuyQty,
        'Transfer Cabang': analysis.transferNote ?? '-',
        ...(canViewSuppliers
          ? {
              'Supplier Termurah': item.best_supplier_name ?? '-',
              'Harga Termurah': item.best_supplier_price ?? 0,
            }
          : {}),
      }));
      const wsDetail = XLSX.utils.json_to_sheet(detailRows);
      XLSX.utils.book_append_sheet(wb, wsDetail, 'Laporan Stok');

      const transferRows = analyzedRows
        .filter((r) => r.analysis.action === 'TRANSFER')
        .map(({ item, analysis }) => ({
          Kode: item.kode_barang,
          'Nama Barang': item.nama_produk,
          Kategori: item.category_name,
          Dari: analysis.transferFrom ?? '',
          Tujuan: analysis.transferTo ?? '',
          'Saran Transfer (Pcs)': analysis.transferQty,
          'Sisa Surplus Pengirim': analysis.remainingSurplus,
          'Stok Jogja': item.jogja_stock,
          'Min Jogja': item.jogja_min_stock,
          'Stok Semarang': item.semarang_stock,
          'Min Semarang': item.semarang_min_stock,
        }));
      const wsTransfer = XLSX.utils.json_to_sheet(transferRows);
      XLSX.utils.book_append_sheet(wb, wsTransfer, 'Peluang Transfer');

      const negativeRows = analyzedRows
        .filter((r) => r.analysis.hasNegativeStock)
        .map(({ item, analysis }) => ({
          Kode: item.kode_barang,
          'Nama Barang': item.nama_produk,
          Kategori: item.category_name,
          'Stok Jogja': item.jogja_stock,
          'Stok Semarang': item.semarang_stock,
          'Total Stok': item.total_stock,
          'Dapat Dijual': item.available_to_sell,
          'Keterangan Minus': analysis.negativeNote ?? 'Stok Minus',
        }));
      if (negativeRows.length > 0) {
        const wsNeg = XLSX.utils.json_to_sheet(negativeRows);
        XLSX.utils.book_append_sheet(wb, wsNeg, 'Stok Minus');
      }

      const dateStamp = new Date().toISOString().slice(0, 10);
      XLSX.writeFile(wb, `Laporan_Stok_Pembelian_${dateStamp}.xlsx`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat file Excel.');
    } finally {
      setExportBusy(false);
    }
  }

  if (loading && !workspace) {
    return (
      <div className="apple-card p-10 text-center text-sm text-[var(--ink-muted)]">
        Memuat data stok multi-gudang & analisa pergerakan...
      </div>
    );
  }

  if (!workspace) {
    return (
      <div className="apple-card p-8 text-center">
        <p className="text-sm font-medium text-[var(--ink-muted)]">
          Workspace Sub Pembelian belum tersedia.
        </p>
        <button
          type="button"
          onClick={() => void onRefresh()}
          className="mt-3 rounded-xl border border-[var(--border-subtle)] bg-white px-4 py-2 text-xs font-semibold text-[var(--ink-primary)]"
        >
          Muat Ulang Data
        </button>
      </div>
    );
  }

  const modeHeading: Record<PurchasingPanelMode, { title: string; subtitle: string }> = {
    stock_monitor: {
      title: 'Monitoring Stok & Saran Belanja',
      subtitle:
        'Pantau stok Gudang Yogyakarta, Gudang Semarang, dan Total Gabungan real-time dari Accurate beserta deteksi barang menipis.',
    },
    stock_transfer: {
      title: 'Peluang Transfer Antar Gudang',
      subtitle:
        'Daftar otomatis barang yang satu cabang sudah menipis, tetapi cabang lain masih memiliki surplus aman di atas minimum stok.',
    },
    stock_setting: {
      title: 'Setting Minimum Stok & Pergerakan Barang',
      subtitle:
        'Atur batas minimum stok Jogja, Semarang, dan label kecepatan pergerakan tiap barang (Super Fast, Fast, Slow Rutin, Dead Stock).',
    },
    stock_analytics: {
      title: `Analisa Pergerakan Stok (${activeSettings.analysis_months} Bulan) & Rumus`,
      subtitle:
        'Tarik riwayat keluar masuk Accurate per bulan (dikurangi pemindahan gudang) dan kombinasikan hitungan sistem dengan kunci manual Anda.',
    },
    stock_report: {
      title: 'Laporan Stok & Rekap Per Kategori',
      subtitle:
        'Ringkasan posisi stok per kategori, item kritis/perlu beli, peluang transfer cabang, dan ekspor Excel siap kirim.',
    },
  };

  return (
    <div className="space-y-4">
      {/* Header + Action Toolbar */}
      <div className="apple-card p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold tracking-tight text-[var(--ink-primary)]">
                {modeHeading[mode].title}
              </h2>
              {!canManage && (
                <span className="rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11px] font-bold text-sky-700">
                  Mode Lihat Saja · Kepala Penjualan
                </span>
              )}
            </div>
            <p className="text-xs leading-relaxed text-[var(--ink-muted)]">
              {modeHeading[mode].subtitle}
            </p>
            <p className="text-[11px] text-[var(--ink-muted)]">
              Sync Stok Terakhir:{' '}
              <span className="font-semibold text-[var(--ink-secondary)]">
                {formatDateTimeShort(workspace.settings.last_stock_sync_at)}
              </span>{' '}
              • Analisa Gerak:{' '}
              <span className="font-semibold text-[var(--ink-secondary)]">
                {formatDateTimeShort(workspace.settings.last_analytics_sync_at)}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canManage && (
              <>
                <button
                  type="button"
                  disabled={syncStockBusy || analyticsBusy}
                  onClick={() => void handleSyncWarehouseStocks()}
                  className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[var(--brand-700)] px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[var(--brand-800)] disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${syncStockBusy ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  {syncStockBusy ? 'Menarik Stok...' : 'Sync Stok Gudang'}
                </button>

                {mode === 'stock_analytics' && (
                  <button
                    type="button"
                    disabled={analyticsBusy || syncStockBusy}
                    onClick={() => void handleSyncStockAnalytics()}
                    className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-[var(--brand-700)] transition hover:bg-emerald-100 disabled:opacity-50"
                  >
                    <BarChart3
                      className={`h-3.5 w-3.5 ${analyticsBusy ? 'animate-pulse' : ''}`}
                      aria-hidden="true"
                    />
                    {analyticsBusy
                      ? analyticsProgress ?? 'Menghitung...'
                      : `Tarik Analisa ${activeSettings.analysis_months} Bln`}
                  </button>
                )}
              </>
            )}

            {mode === 'stock_report' && (
              <button
                type="button"
                disabled={exportBusy || analyzedRows.length === 0}
                onClick={() => void handleExportExcel()}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-white px-3.5 py-2 text-xs font-bold text-[var(--ink-primary)] transition hover:bg-[var(--bg-subtle)] disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                {exportBusy ? 'Membuat Excel...' : 'Download Excel (.xlsx)'}
              </button>
            )}
          </div>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="mt-3 rounded-xl border border-red-200 bg-[var(--danger-50)] px-3.5 py-2.5 text-xs font-medium text-[var(--danger-600)]"
          >
            {errorMsg}
          </div>
        )}
      </div>

      {/* KPI Cards */}
      {mode === 'stock_monitor' && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <button
            type="button"
            onClick={() => setMonitorFilter('ALL')}
            className={`apple-card p-3.5 text-left transition ${
              monitorFilter === 'ALL' ? 'ring-2 ring-[var(--brand-600)]' : 'hover:border-black/15'
            }`}
          >
            <p className="text-[11px] font-semibold text-[var(--ink-muted)]">Total Item Aktif</p>
            <p className="tabular-nums mt-1 text-2xl font-bold text-[var(--ink-primary)]">
              {formatNumber(counts.total)}
            </p>
            <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
              {formatNumber(counts.monitored)} terpasang minimum stok
            </p>
          </button>

          <button
            type="button"
            onClick={() => setMonitorFilter('BUY')}
            className={`apple-card p-3.5 text-left transition ${
              monitorFilter === 'BUY' ? 'ring-2 ring-red-500' : 'hover:border-black/15'
            }`}
          >
            <p className="text-[11px] font-semibold text-[var(--danger-600)]">
              Menipis · Wajib Beli
            </p>
            <p className="tabular-nums mt-1 text-2xl font-bold text-[var(--danger-600)]">
              {formatNumber(counts.buy)}
            </p>
            <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
              Tidak bisa ditutupi transfer cabang
            </p>
          </button>

          <button
            type="button"
            onClick={() => setMonitorFilter('TRANSFER')}
            className={`apple-card p-3.5 text-left transition ${
              monitorFilter === 'TRANSFER' ? 'ring-2 ring-amber-500' : 'hover:border-black/15'
            }`}
          >
            <p className="text-[11px] font-semibold text-[var(--warn-700)]">
              Bisa Transfer Cabang
            </p>
            <p className="tabular-nums mt-1 text-2xl font-bold text-[var(--warn-700)]">
              {formatNumber(counts.transfer)}
            </p>
            <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
              Cabang lain punya surplus stok
            </p>
          </button>

          <button
            type="button"
            onClick={() => setMonitorFilter('NEGATIVE')}
            className={`apple-card p-3.5 text-left transition ${
              monitorFilter === 'NEGATIVE' ? 'ring-2 ring-rose-600' : 'hover:border-black/15'
            }`}
          >
            <p className="text-[11px] font-semibold text-rose-700">Stok Minus (&lt; 0)</p>
            <p className="tabular-nums mt-1 text-2xl font-bold text-rose-700">
              {formatNumber(counts.negative)}
            </p>
            <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
              Perlu cek gudang / Accurate
            </p>
          </button>

          <button
            type="button"
            onClick={() => setMonitorFilter('SAFE')}
            className={`apple-card p-3.5 text-left transition ${
              monitorFilter === 'SAFE' ? 'ring-2 ring-[var(--brand-600)]' : 'hover:border-black/15'
            }`}
          >
            <p className="text-[11px] font-semibold text-[var(--brand-700)]">Stok Aman</p>
            <p className="tabular-nums mt-1 text-2xl font-bold text-[var(--brand-700)]">
              {formatNumber(counts.safe)}
            </p>
            <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
              {formatNumber(counts.unmonitored)} item belum dipantau
            </p>
          </button>
        </div>
      )}

      {/* Formula Settings Card (Mode Analisa 6 Bln & Rumus) */}
      {mode === 'stock_analytics' && (
        <form onSubmit={(e) => void handleSaveFormula(e)} className="apple-card p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-[var(--brand-700)]" aria-hidden="true" />
              <h3 className="text-sm font-bold text-[var(--ink-primary)]">
                Setting Rumus & Batas Klasifikasi Pergerakan Accurate
              </h3>
            </div>
            {counts.diffUnlockedRecCount > 0 && canManage && (
              <button
                type="button"
                disabled={applyAllBusy}
                onClick={() => void handleApplyAllRecommendations()}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[var(--brand-700)] px-3.5 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-[var(--brand-800)] disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                {applyAllBusy
                  ? 'Menerapkan...'
                  : `Terapkan Hitungan Accurate (${formatNumber(counts.diffUnlockedRecCount)} Barang)`}
              </button>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-[var(--ink-secondary)]">
                Periode Bulan Kalender Penuh
              </span>
              <select
                disabled={!canManage}
                value={activeSettings.analysis_months}
                onChange={(e) => {
                  const m = Number(e.target.value) as 3 | 5 | 6 | 12;
                  setFormulaDraft({ ...activeSettings, analysis_months: m });
                }}
                className="min-h-10 w-full rounded-xl border border-[var(--border-subtle)] bg-white px-3 text-xs font-semibold text-[var(--ink-primary)] disabled:bg-[var(--bg-subtle)]"
              >
                <option value={3}>3 Bulan Penuh Terakhir</option>
                <option value={5}>5 Bulan Penuh Terakhir</option>
                <option value={6}>6 Bulan Penuh Terakhir</option>
                <option value={12}>12 Bulan Penuh Terakhir</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-[var(--ink-secondary)]">
                Super Fast ≥ (Pcs/bln)
              </span>
              <input
                type="text"
                inputMode="numeric"
                disabled={!canManage}
                value={formatDotInput(activeSettings.super_fast_monthly_min)}
                onChange={(e) =>
                  setFormulaDraft({
                    ...activeSettings,
                    super_fast_monthly_min: parseDigits(e.target.value),
                  })
                }
                className="tabular-nums min-h-10 w-full rounded-xl border border-[var(--border-subtle)] bg-white px-3 text-xs font-bold text-[var(--ink-primary)] disabled:bg-[var(--bg-subtle)]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-[var(--ink-secondary)]">
                Fast Moving ≥ (Pcs/bln)
              </span>
              <input
                type="text"
                inputMode="numeric"
                disabled={!canManage}
                value={formatDotInput(activeSettings.fast_monthly_min)}
                onChange={(e) =>
                  setFormulaDraft({
                    ...activeSettings,
                    fast_monthly_min: parseDigits(e.target.value),
                  })
                }
                className="tabular-nums min-h-10 w-full rounded-xl border border-[var(--border-subtle)] bg-white px-3 text-xs font-bold text-[var(--ink-primary)] disabled:bg-[var(--bg-subtle)]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-[var(--ink-secondary)]">
                Medium Moving ≥ (Pcs/bln)
              </span>
              <input
                type="text"
                inputMode="numeric"
                disabled={!canManage}
                value={formatDotInput(activeSettings.medium_monthly_min)}
                onChange={(e) =>
                  setFormulaDraft({
                    ...activeSettings,
                    medium_monthly_min: parseDigits(e.target.value),
                  })
                }
                className="tabular-nums min-h-10 w-full rounded-xl border border-[var(--border-subtle)] bg-white px-3 text-xs font-bold text-[var(--ink-primary)] disabled:bg-[var(--bg-subtle)]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-[var(--ink-secondary)]">
                Slow Rutin Min. (Bulan Laku)
              </span>
              <input
                type="text"
                inputMode="numeric"
                disabled={!canManage}
                value={formatDotInput(activeSettings.slow_rutin_min_months)}
                onChange={(e) =>
                  setFormulaDraft({
                    ...activeSettings,
                    slow_rutin_min_months: Math.max(
                      1,
                      Math.min(activeSettings.analysis_months, parseDigits(e.target.value) || 1)
                    ),
                  })
                }
                className="tabular-nums min-h-10 w-full rounded-xl border border-[var(--border-subtle)] bg-white px-3 text-xs font-bold text-[var(--ink-primary)] disabled:bg-[var(--bg-subtle)]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-[var(--ink-secondary)]">
                Buffer Utama (Hari Aman)
              </span>
              <input
                type="text"
                inputMode="numeric"
                disabled={!canManage}
                value={formatDotInput(activeSettings.target_buffer_days)}
                onChange={(e) =>
                  setFormulaDraft({
                    ...activeSettings,
                    target_buffer_days: parseDigits(e.target.value),
                  })
                }
                className="tabular-nums min-h-10 w-full rounded-xl border border-[var(--border-subtle)] bg-white px-3 text-xs font-bold text-[var(--ink-primary)] disabled:bg-[var(--bg-subtle)]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-[var(--ink-secondary)]">
                Mode Buffer Per Kelas
              </span>
              <select
                disabled={!canManage}
                value={activeSettings.buffer_mode ?? 'TIERED'}
                onChange={(e) =>
                  setFormulaDraft({
                    ...activeSettings,
                    buffer_mode: e.target.value as BufferMode,
                  })
                }
                className="min-h-10 w-full rounded-xl border border-[var(--border-subtle)] bg-white px-3 text-xs font-semibold text-[var(--ink-primary)] disabled:bg-[var(--bg-subtle)]"
              >
                <option value="TIERED">Bertingkat Otomatis (Rekomendasi)</option>
                <option value="UNIFORM">Seragam ({formatNumber(activeSettings.target_buffer_days)} Hari)</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-[var(--ink-secondary)]">
                Dasar Hitung Min Stok (Pilihan)
              </span>
              <select
                disabled={!canManage}
                value={activeSettings.min_stock_basis}
                onChange={(e) =>
                  setFormulaDraft({
                    ...activeSettings,
                    min_stock_basis: e.target.value as MinStockBasis,
                  })
                }
                className="min-h-10 w-full rounded-xl border border-[var(--border-subtle)] bg-white px-3 text-xs font-semibold text-[var(--ink-primary)] disabled:bg-[var(--bg-subtle)]"
              >
                <option value="MAX_AVG_LAST">MAX(Rata2; Bln Terakhir) — Antisipasi Naik</option>
                <option value="AVG_ONLY">Rata-rata N Bulan — Hemat Stok</option>
                <option value="BLENDED">Jalan Tengah (Rata2 + MAX ÷ 2)</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-[var(--ink-secondary)]">
                Mode Penerapan (Opsi A+B)
              </span>
              <select
                disabled={!canManage}
                value={activeSettings.apply_mode}
                onChange={(e) =>
                  setFormulaDraft({
                    ...activeSettings,
                    apply_mode: e.target.value as StockApplyMode,
                  })
                }
                className="min-h-10 w-full rounded-xl border border-[var(--border-subtle)] bg-white px-3 text-xs font-semibold text-[var(--ink-primary)] disabled:bg-[var(--bg-subtle)]"
              >
                <option value="OPTIONAL">Cek Saran Manual (Opsional)</option>
                <option value="AUTO_UNLOCKED">Otomatis Non-Kunci Manual</option>
              </select>
            </label>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
            <p className="text-[11px] text-[var(--ink-muted)]">
              {(activeSettings.buffer_mode ?? 'TIERED') === 'TIERED' ? (
                <>
                  <strong>Bertingkat Otomatis:</strong> Super Fast{' '}
                  {Math.max(activeSettings.target_buffer_days, 21)} hr · Fast{' '}
                  {activeSettings.target_buffer_days} hr · Medium{' '}
                  {Math.max(7, Math.min(activeSettings.target_buffer_days, 14))} hr · Slow Rutin{' '}
                  {Math.max(7, Math.round(activeSettings.target_buffer_days * 0.67))} hr ·{' '}
                  <strong>Musiman / Jarang / Stagnan / Printing = Min 0</strong>.
                </>
              ) : (
                <>
                  <strong>Seragam:</strong> Super Fast s/d Slow Rutin pakai{' '}
                  {activeSettings.target_buffer_days} hari penuh ·{' '}
                  <strong>Musiman / Jarang / Stagnan / Printing = Min 0</strong>.
                </>
              )}
            </p>
            {canManage && (
              <button
                type="submit"
                disabled={savingFormula}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-white px-3.5 py-1.5 text-xs font-bold text-[var(--ink-primary)] transition hover:bg-[var(--bg-subtle)] disabled:opacity-50"
              >
                {savingFormula ? 'Menyimpan...' : 'Simpan Rumus'}
              </button>
            )}
          </div>
        </form>
      )}

      {/* Report Executive & Category Summary */}
      {mode === 'stock_report' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="apple-card p-3.5">
              <p className="text-[11px] font-semibold text-[var(--ink-muted)]">
                Total Stok Jogja
              </p>
              <p className="tabular-nums mt-1 text-xl font-bold text-[var(--ink-primary)]">
                {formatNumber(counts.totalJogjaStock)} Pcs
              </p>
            </div>
            <div className="apple-card p-3.5">
              <p className="text-[11px] font-semibold text-[var(--ink-muted)]">
                Total Stok Semarang
              </p>
              <p className="tabular-nums mt-1 text-xl font-bold text-[var(--ink-primary)]">
                {formatNumber(counts.totalSmgStock)} Pcs
              </p>
            </div>
            <div className="apple-card p-3.5">
              <p className="text-[11px] font-semibold text-[var(--danger-600)]">
                Item Perlu PO / Beli
              </p>
              <p className="tabular-nums mt-1 text-xl font-bold text-[var(--danger-600)]">
                {formatNumber(counts.buy)} Barang
              </p>
            </div>
            <div className="apple-card p-3.5">
              <p className="text-[11px] font-semibold text-[var(--warn-700)]">
                Transfer + Dead Stock
              </p>
              <p className="tabular-nums mt-1 text-xl font-bold text-[var(--ink-primary)]">
                {formatNumber(counts.transfer)} Trf • {formatNumber(counts.dead)} Dead
              </p>
            </div>
          </div>

          <div className="apple-card overflow-hidden">
            <div className="border-b border-[var(--border-subtle)] px-4 py-3">
              <h3 className="text-xs font-bold tracking-wider text-[var(--ink-secondary)] uppercase">
                Ringkasan Stok Per Kategori
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[11px] font-bold text-[var(--ink-muted)]">
                  <tr>
                    <th className="px-4 py-2.5">Kategori</th>
                    <th className="px-3 py-2.5 text-right">Item</th>
                    <th className="px-3 py-2.5 text-right">Jogja (Pcs)</th>
                    <th className="px-3 py-2.5 text-right">Semarang (Pcs)</th>
                    <th className="px-3 py-2.5 text-right">Total Gabungan</th>
                    <th className="px-3 py-2.5 text-right">Perlu Beli</th>
                    <th className="px-4 py-2.5 text-right">Bisa Transfer</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {categorySummary.map((c) => (
                    <tr key={c.id} className="hover:bg-[var(--bg-subtle)]/60">
                      <td className="px-4 py-2.5 font-semibold text-[var(--ink-primary)]">
                        {c.name}
                      </td>
                      <td className="tabular-nums px-3 py-2.5 text-right text-[var(--ink-muted)]">
                        {formatNumber(c.count)}
                      </td>
                      <td className="tabular-nums px-3 py-2.5 text-right font-medium text-[var(--ink-primary)]">
                        {formatNumber(c.jogjaStock)}
                      </td>
                      <td className="tabular-nums px-3 py-2.5 text-right font-medium text-[var(--ink-primary)]">
                        {formatNumber(c.smgStock)}
                      </td>
                      <td className="tabular-nums px-3 py-2.5 text-right font-bold text-[var(--ink-primary)]">
                        {formatNumber(c.totalStock)}
                      </td>
                      <td className="tabular-nums px-3 py-2.5 text-right font-bold text-[var(--danger-600)]">
                        {formatNumber(c.buyCount)}
                      </td>
                      <td className="tabular-nums px-4 py-2.5 text-right font-bold text-[var(--warn-700)]">
                        {formatNumber(c.transferCount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Live Search + Contextual Filter Bar (All 5 Tabs) */}
      <div className="apple-card p-4">
        <div className="relative">
          <label htmlFor={searchInputId} className="sr-only">
            Cari produk di Sub Pembelian
          </label>
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
            aria-hidden="true"
          />
          <input
            id={searchInputId}
            type="search"
            value={query}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => {
              blurTimerRef.current = setTimeout(() => setSearchFocused(false), 180);
            }}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari nama barang, kode barang, kategori, atau supplier termurah..."
            className="min-h-11 w-full rounded-xl border border-[var(--border-subtle)] bg-white pr-10 pl-10 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-600)] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              aria-label="Hapus pencarian"
              onClick={() => setQuery('')}
              className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1 text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}

          {/* Live Search Quick-Pick Dropdown */}
          {searchFocused && query.trim().length > 0 && liveSuggestions.length > 0 && (
            <div className="absolute right-0 left-0 z-30 mt-1.5 max-h-80 overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-white p-1.5 shadow-xl">
              <p className="px-2.5 py-1 text-[10px] font-bold tracking-wider text-[var(--ink-muted)] uppercase">
                Saran Cepat ({formatNumber(liveSuggestions.length)})
              </p>
              {liveSuggestions.map((row) => (
                <button
                  key={row.item.product_id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setQuery(row.item.nama_produk);
                    setSearchFocused(false);
                  }}
                  className="flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-left text-xs transition hover:bg-[var(--bg-subtle)]"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[var(--ink-primary)]">
                      <span className="mr-1.5 font-mono text-[11px] text-[var(--ink-muted)]">
                        {row.item.kode_barang}
                      </span>
                      {row.item.nama_produk}
                    </p>
                    <p className="text-[11px] text-[var(--ink-muted)]">
                      Jogja {formatNumber(row.item.jogja_stock)} • Semarang{' '}
                      {formatNumber(row.item.semarang_stock)} • Total{' '}
                      <span className="font-bold text-[var(--ink-primary)]">
                        {formatNumber(row.item.total_stock)}
                      </span>
                    </p>
                  </div>
                  <ActionBadge analysis={row.analysis} />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Mode-specific filter pills + Category filter pills */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {mode === 'stock_monitor' && (
              <>
                {(
                  [
                    ['ALL', `Semua (${formatNumber(counts.total)})`],
                    ['BUY', `Wajib Beli (${formatNumber(counts.buy)})`],
                    ['TRANSFER', `Bisa Transfer (${formatNumber(counts.transfer)})`],
                    ['NEGATIVE', `Stok Minus (${formatNumber(counts.negative)})`],
                    ['SAFE', `Aman (${formatNumber(counts.safe)})`],
                    ['UNMONITORED', `Belum Dipantau (${formatNumber(counts.unmonitored)})`],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setMonitorFilter(k)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                      monitorFilter === k
                        ? k === 'NEGATIVE'
                          ? 'bg-rose-700 text-white'
                          : 'bg-[var(--brand-700)] text-white'
                        : k === 'NEGATIVE' && counts.negative > 0
                          ? 'bg-rose-50 text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100'
                          : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:bg-black/[0.06]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </>
            )}

            {mode === 'stock_transfer' && (
              <>
                {(
                  [
                    ['ALL', `Semua Transfer (${formatNumber(counts.transfer)})`],
                    ['SMG_TO_JOG', `Semarang → Jogja (${formatNumber(counts.transferSmgToJog)})`],
                    ['JOG_TO_SMG', `Jogja → Semarang (${formatNumber(counts.transferJogToSmg)})`],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setTransferDirFilter(k)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                      transferDirFilter === k
                        ? 'bg-amber-600 text-white'
                        : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:bg-black/[0.06]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </>
            )}

            {mode === 'stock_report' && (
              <>
                {(
                  [
                    ['ALL', 'Semua Barang'],
                    ['BUY', `Menipis & Saran PO (${formatNumber(counts.buy)})`],
                    ['TRANSFER', `Peluang Transfer (${formatNumber(counts.transfer)})`],
                    ['NEGATIVE', `Stok Minus (${formatNumber(counts.negative)})`],
                    ['DEAD_STOCK', `Dead Stock (${formatNumber(counts.dead)})`],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setReportFilter(k)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                      reportFilter === k
                        ? k === 'NEGATIVE'
                          ? 'bg-rose-700 text-white'
                          : 'bg-[var(--brand-700)] text-white'
                        : k === 'NEGATIVE' && counts.negative > 0
                          ? 'bg-rose-50 text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100'
                          : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:bg-black/[0.06]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </>
            )}
          </div>

          <p className="text-xs text-[var(--ink-muted)]">
            Menampilkan{' '}
            <span className="font-bold text-[var(--ink-primary)]">
              {formatNumber(filteredRows.length)}
            </span>{' '}
            produk
          </p>
        </div>

        {/* Category filter bar (1 horizontal scrollable row on mobile) */}
        <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setCatFilter('ALL')}
            className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
              catFilter === 'ALL'
                ? 'bg-[var(--ink-primary)] text-white'
                : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:bg-black/[0.06]'
            }`}
          >
            Semua Kategori
          </button>
          {workspace.categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCatFilter(cat.id)}
              className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                catFilter === cat.id
                  ? 'bg-[var(--ink-primary)] text-white'
                  : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:bg-black/[0.06]'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>

        {/* Pergerakan Barang filter bar (Berlaku di semua tab Sub Pembelian) */}
        <div
          role="group"
          aria-label="Filter Pergerakan Barang"
          className="mt-2 flex items-center gap-1.5 overflow-x-auto pb-1"
        >
          <span className="shrink-0 pr-1 text-[11px] font-bold text-[var(--ink-muted)]">
            Pergerakan:
          </span>
          <button
            type="button"
            onClick={() => setMoveFilter('ALL')}
            className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
              moveFilter === 'ALL'
                ? 'bg-[var(--brand-700)] text-white'
                : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:bg-black/[0.06]'
            }`}
          >
            Semua Pergerakan
          </button>
          {ORDERED_MOVE_TYPES.map((k) => {
            const cnt = analyzedRows.filter((r) => {
              if (mode === 'stock_analytics' && k !== 'UNSET') {
                return (r.item.move_type !== 'UNSET' ? r.item.move_type : r.formulaRec.moveType) === k;
              }
              return r.item.move_type === k;
            }).length;
            return (
              <button
                key={k}
                type="button"
                onClick={() => setMoveFilter(k)}
                className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  moveFilter === k
                    ? 'bg-[var(--brand-700)] text-white'
                    : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:bg-black/[0.06]'
                }`}
              >
                {MOVE_TYPE_META[k].shortLabel} ({formatNumber(cnt)})
              </button>
            );
          })}
        </div>
      </div>

      {/* Main List / Table Content */}
      {filteredRows.length === 0 ? (
        <div className="apple-card p-10 text-center">
          <PackageCheck
            className="mx-auto h-8 w-8 text-[var(--ink-muted)]"
            aria-hidden="true"
          />
          <p className="mt-2 text-sm font-semibold text-[var(--ink-primary)]">
            Tidak ada produk yang cocok dengan filter ini
          </p>
          <p className="mt-1 text-xs text-[var(--ink-muted)]">
            {mode === 'stock_transfer'
              ? 'Belum ada barang dengan kondisi satu cabang menipis dan cabang lain surplus ≥ 500 Pcs.'
              : 'Coba ubah kata kunci pencarian atau pilih filter lain.'}
          </p>
        </div>
      ) : mode === 'stock_transfer' ? (
        <div className="grid gap-3 md:grid-cols-2">
          {filteredRows.map(({ item, analysis }) => (
            <div key={item.product_id} className="apple-card space-y-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[11px] font-semibold text-[var(--ink-muted)]">
                      {item.kode_barang}
                    </span>
                    <span className="rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ink-secondary)]">
                      {item.category_name}
                    </span>
                  </div>
                  <h3 className="mt-0.5 text-sm font-bold text-[var(--ink-primary)]">
                    {item.nama_produk}
                  </h3>
                </div>
                <span className="shrink-0 rounded-full border border-amber-300 bg-[var(--warn-50)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--warn-700)]">
                  Saran Transfer {formatNumber(analysis.transferQty)} Pcs
                </span>
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs">
                <p className="font-bold text-amber-900">
                  {analysis.transferFrom} → {analysis.transferTo}
                </p>
                <p className="mt-0.5 text-amber-800">
                  Pindahkan <span className="font-bold">{formatNumber(analysis.transferQty)} Pcs</span>{' '}
                  (sisa surplus cabang pengirim setelah transfer:{' '}
                  <span className="font-bold">{formatNumber(analysis.remainingSurplus)} Pcs</span>)
                </p>
              </div>

              <div className="grid grid-cols-3 gap-2 text-xs">
                <div
                  className={`rounded-xl border p-2 ${
                    analysis.jogjaLow
                      ? 'border-red-200 bg-red-50/60'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50'
                  }`}
                >
                  <p className="text-[10px] font-semibold text-[var(--ink-muted)]">Gudang Jogja</p>
                  <p className="tabular-nums font-bold text-[var(--ink-primary)]">
                    {formatNumber(item.jogja_stock)}
                  </p>
                  <p className="tabular-nums text-[10px] text-[var(--ink-muted)]">
                    Min {formatNumber(item.jogja_min_stock)}
                  </p>
                </div>
                <div
                  className={`rounded-xl border p-2 ${
                    analysis.smgLow
                      ? 'border-red-200 bg-red-50/60'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50'
                  }`}
                >
                  <p className="text-[10px] font-semibold text-[var(--ink-muted)]">
                    Gudang Semarang
                  </p>
                  <p className="tabular-nums font-bold text-[var(--ink-primary)]">
                    {formatNumber(item.semarang_stock)}
                  </p>
                  <p className="tabular-nums text-[10px] text-[var(--ink-muted)]">
                    Min {formatNumber(item.semarang_min_stock)}
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 p-2">
                  <p className="text-[10px] font-semibold text-[var(--ink-muted)]">Total Stok</p>
                  <p className="tabular-nums font-bold text-[var(--ink-primary)]">
                    {formatNumber(item.total_stock)}
                  </p>
                  <p className="tabular-nums text-[10px] text-[var(--ink-muted)]">
                    {analysis.daysOfStockLeft !== null
                      ? `± ${analysis.daysOfStockLeft} hari`
                      : 'Rata2 belum dihitung'}
                  </p>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : mode === 'stock_analytics' ? (
        <div className="apple-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[11px] font-bold text-[var(--ink-muted)]">
                <tr>
                  <th className="px-4 py-3">Kode & Nama Barang</th>
                  <th className="px-3 py-3 text-right">
                    Total Jual ({activeSettings.analysis_months} Bln)
                  </th>
                  <th className="px-3 py-3 text-right">Rata2 vs Bln Terakhir</th>
                  <th className="px-3 py-3 text-right">Stok Saat Ini</th>
                  <th className="px-3 py-3">Status Tersimpan</th>
                  <th className="px-3 py-3">Hitungan Accurate & Min Stok</th>
                  {canManage && <th className="px-4 py-3 text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filteredRows.map((row) => {
                  const { item, formulaRec } = row;
                  const currentMeta = MOVE_TYPE_META[item.move_type];
                  const recMeta = MOVE_TYPE_META[formulaRec.moveType];
                  const differs =
                    item.move_type !== formulaRec.moveType ||
                    item.jogja_min_stock !== formulaRec.jogjaMin ||
                    item.semarang_min_stock !== formulaRec.semarangMin;

                  return (
                    <tr key={item.product_id} className="hover:bg-[var(--bg-subtle)]/50">
                      <td className="px-4 py-3 align-top">
                        <div className="font-mono text-[11px] text-[var(--ink-muted)]">
                          {item.kode_barang} • {item.category_name}
                        </div>
                        <div className="font-bold text-[var(--ink-primary)]">
                          {item.nama_produk}
                        </div>
                      </td>
                      <td className="tabular-nums px-3 py-3 text-right align-top">
                        <div className="font-semibold text-[var(--ink-primary)]">
                          {formatNumber(item.net_out_period)} Pcs
                        </div>
                        <div className="text-[10px] text-[var(--ink-muted)]">
                          Laku {item.active_months_count}/{item.period_months} bln
                        </div>
                      </td>
                      <td className="tabular-nums px-3 py-3 text-right align-top">
                        <div className="font-bold text-[var(--ink-primary)]">
                          Acuan MAX {formatNumber(formulaRec.maxRate)}/bln
                        </div>
                        <div className="text-[10px] text-[var(--ink-muted)]">
                          Rata2 {formatNumber(item.avg_monthly_out)} •{' '}
                          {item.last_month_label ?? 'Bln Terakhir'}{' '}
                          {formatNumber(item.last_month_out)}
                        </div>
                        <div className="text-[10px] text-[var(--ink-muted)]">
                          Jgj {formatNumber(item.jogja_out_monthly)} • Smg{' '}
                          {formatNumber(item.semarang_out_monthly)}
                        </div>
                      </td>
                      <td className="tabular-nums px-3 py-3 text-right align-top">
                        <div className="font-bold text-[var(--ink-primary)]">
                          {formatNumber(item.total_stock)}
                        </div>
                        <div className="text-[10px] text-[var(--ink-muted)]">
                          Jgj {formatNumber(item.jogja_stock)} • Smg{' '}
                          {formatNumber(item.semarang_stock)}
                        </div>
                      </td>
                      <td className="px-3 py-3 align-top">
                        <span
                          className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${currentMeta.badgeClass}`}
                        >
                          {currentMeta.label}
                        </span>
                        <div className="tabular-nums mt-1 text-[11px] text-[var(--ink-secondary)]">
                          Min Jgj {formatNumber(item.jogja_min_stock)} · Smg{' '}
                          {formatNumber(item.semarang_min_stock)}
                        </div>
                        {item.locked_manual && (
                          <span className="mt-1 inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                            <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                            Terkunci Manual
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 align-top">
                        {item.analytics_synced_at ? (
                          <>
                            <span
                              className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${recMeta.badgeClass}`}
                            >
                              {recMeta.label}
                            </span>
                            <div className="tabular-nums mt-1 text-[11px] font-bold text-[var(--ink-primary)]">
                              {formulaRec.printingExcluded ? (
                                <span className="text-[var(--ink-muted)]">
                                  Min 0 (Printing · Pesan Saat Order)
                                </span>
                              ) : formulaRec.effectiveBufferDays <= 0 ? (
                                <span className="text-[var(--ink-muted)]">
                                  Min 0 (Tanpa Alarm PO)
                                </span>
                              ) : (
                                <>
                                  Min Jgj {formatNumber(formulaRec.jogjaMin)} · Smg{' '}
                                  {formatNumber(formulaRec.semarangMin)} ({formulaRec.effectiveBufferDays}{' '}
                                  hr)
                                </>
                              )}
                            </div>
                            {!formulaRec.printingExcluded && formulaRec.effectiveBufferDays > 0 && (
                              <div className="tabular-nums text-[10px] text-[var(--ink-muted)]">
                                Dari Rata2: {formatNumber(formulaRec.jogjaMinFromAvg)} /{' '}
                                {formatNumber(formulaRec.smgMinFromAvg)} • MAX:{' '}
                                {formatNumber(formulaRec.jogjaMinFromMax)} /{' '}
                                {formatNumber(formulaRec.smgMinFromMax)}
                              </div>
                            )}
                          </>
                        ) : (
                          <span className="text-[11px] text-[var(--ink-muted)]">
                            Belum ditarik
                          </span>
                        )}
                      </td>
                      {canManage && (
                        <td className="px-4 py-3 text-right align-top">
                          <div className="flex flex-col items-end gap-1.5">
                            {item.analytics_synced_at && differs && (
                              <button
                                type="button"
                                disabled={applyingRowId === item.product_id}
                                onClick={() => void handleApplyOneRecommendation(row)}
                                className="rounded-lg bg-[var(--brand-700)] px-2.5 py-1 text-[11px] font-bold text-white transition hover:bg-[var(--brand-800)] disabled:opacity-50"
                              >
                                {applyingRowId === item.product_id
                                  ? 'Menyimpan...'
                                  : 'Pakai Hitungan'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditModal(row)}
                              className="rounded-lg border border-[var(--border-subtle)] bg-white px-2.5 py-1 text-[11px] font-semibold text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
                            >
                              Kunci / Edit Manual
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Shared Clean Responsive Table/Cards for stock_monitor, stock_setting, stock_report */
        <div className="apple-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[11px] font-bold text-[var(--ink-muted)]">
                <tr>
                  <th className="px-4 py-3">Kode & Nama Barang</th>
                  <th className="px-3 py-3">Pergerakan</th>
                  <th className="px-3 py-3 text-right">Jogja (Stok / Min)</th>
                  <th className="px-3 py-3 text-right">Semarang (Stok / Min)</th>
                  <th className="px-3 py-3 text-right">Total Stok</th>
                  <th className="px-3 py-3">Status & Tindak Lanjut</th>
                  {canManage && <th className="px-4 py-3 text-right">Atur</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filteredRows.map((row) => {
                  const { item, analysis } = row;
                  const moveMeta = MOVE_TYPE_META[item.move_type];
                  return (
                    <tr key={item.product_id} className="hover:bg-[var(--bg-subtle)]/50">
                      <td className="px-4 py-3 align-top">
                        <div className="font-mono text-[11px] text-[var(--ink-muted)]">
                          {item.kode_barang} • {item.category_name}
                        </div>
                        <div className="font-bold text-[var(--ink-primary)]">
                          {item.nama_produk}
                        </div>
                        {item.transit_stock > 0 && (
                          <p className="tabular-nums mt-0.5 text-[10px] font-semibold text-amber-700">
                            Transit AOL: {formatNumber(item.transit_stock)} {item.satuan}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-3 align-top">
                        <span
                          className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${moveMeta.badgeClass}`}
                        >
                          {moveMeta.label}
                        </span>
                        {item.avg_monthly_out > 0 && (
                          <p className="tabular-nums mt-1 text-[10px] text-[var(--ink-muted)]">
                            Keluar ±{formatNumber(item.avg_monthly_out)}/bln
                          </p>
                        )}
                        {item.locked_manual && (
                          <span className="mt-1 inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                            Manual
                          </span>
                        )}
                      </td>
                      <td className="tabular-nums px-3 py-3 text-right align-top">
                        <div
                          className={`font-bold ${
                            analysis.jogjaLow || analysis.jogjaNegative
                              ? 'text-[var(--danger-600)]'
                              : 'text-[var(--ink-primary)]'
                          }`}
                        >
                          {formatNumber(item.jogja_stock)}
                        </div>
                        <div className="text-[10px] text-[var(--ink-muted)]">
                          Min {formatNumber(item.jogja_min_stock)}
                        </div>
                      </td>
                      <td className="tabular-nums px-3 py-3 text-right align-top">
                        <div
                          className={`font-bold ${
                            analysis.smgLow || analysis.smgNegative
                              ? 'text-[var(--danger-600)]'
                              : 'text-[var(--ink-primary)]'
                          }`}
                        >
                          {formatNumber(item.semarang_stock)}
                        </div>
                        <div className="text-[10px] text-[var(--ink-muted)]">
                          Min {formatNumber(item.semarang_min_stock)}
                        </div>
                      </td>
                      <td className="tabular-nums px-3 py-3 text-right align-top">
                        <div
                          className={`font-bold ${
                            analysis.totalNegative
                              ? 'text-[var(--danger-600)]'
                              : 'text-[var(--ink-primary)]'
                          }`}
                        >
                          {formatNumber(item.total_stock)}
                        </div>
                        <div className="text-[10px] text-[var(--ink-muted)]">
                          Dapat dijual {formatNumber(item.available_to_sell)}
                        </div>
                      </td>
                      <td className="px-3 py-3 align-top">
                        <div className="flex flex-wrap items-center gap-1">
                          <ActionBadge analysis={analysis} />
                          {analysis.hasNegativeStock && (
                            <span className="inline-flex items-center rounded-full border border-rose-300 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                              Stok Minus
                            </span>
                          )}
                        </div>
                        {analysis.negativeNote && (
                          <p className="mt-1 text-[11px] font-bold text-rose-700">
                            {analysis.negativeNote}
                          </p>
                        )}
                        {analysis.action === 'BUY' && (
                          <div className="mt-1 space-y-0.5 text-[11px]">
                            <p className="font-bold text-[var(--danger-600)]">
                              Saran Order: {formatNumber(analysis.suggestedBuyQty)}{' '}
                              {item.satuan || 'Pcs'}
                            </p>
                            {canViewSuppliers && item.best_supplier_name && (
                              <p className="text-[10px] text-[var(--ink-secondary)]">
                                Termurah: <span className="font-semibold">{item.best_supplier_name}</span>{' '}
                                ({formatRupiah(item.best_supplier_price)} ·{' '}
                                {formatShortDate(item.best_supplier_date)})
                              </p>
                            )}
                          </div>
                        )}
                        {analysis.action === 'TRANSFER' && analysis.transferNote && (
                          <div className="mt-1 space-y-1">
                            <p className="text-[11px] font-bold text-[var(--warn-700)]">
                              {analysis.transferNote}
                            </p>
                            {onNavigateTab && mode === 'stock_monitor' && (
                              <button
                                type="button"
                                onClick={() => onNavigateTab('stock_transfer')}
                                className="text-[10px] font-bold text-[var(--brand-700)] underline"
                              >
                                Buka Peluang Transfer
                              </button>
                            )}
                          </div>
                        )}
                        {analysis.action === 'SAFE' && analysis.daysOfStockLeft !== null && (
                          <p className="mt-1 text-[10px] text-[var(--ink-muted)]">
                            Estimasi cukup ±{analysis.daysOfStockLeft} hari
                          </p>
                        )}
                      </td>
                      {canManage && (
                        <td className="px-4 py-3 text-right align-top">
                          <button
                            type="button"
                            onClick={() => openEditModal(row)}
                            className="inline-flex min-h-8 items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-white px-2.5 py-1 text-[11px] font-semibold text-[var(--ink-primary)] transition hover:bg-[var(--bg-subtle)]"
                          >
                            <Settings2 className="h-3 w-3" aria-hidden="true" />
                            Atur Min
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Dialog Setting Minimum Stok & Pergerakan per Produk */}
      <dialog
        ref={editDialogRef}
        aria-labelledby={editDialogTitleId}
        className="m-auto w-[min(94vw,520px)] rounded-3xl border border-[var(--border-subtle)] bg-white p-0 text-left shadow-2xl backdrop:bg-black/40"
      >
        {editingItem && (
          <form onSubmit={(e) => void handleSaveEditModal(e)} className="space-y-4 p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-mono text-xs font-bold text-[var(--ink-muted)]">
                  {editingItem.item.kode_barang} • {editingItem.item.category_name}
                </p>
                <h3
                  id={editDialogTitleId}
                  className="mt-0.5 text-base font-bold text-[var(--ink-primary)]"
                >
                  {editingItem.item.nama_produk}
                </h3>
                <p className="tabular-nums mt-1 text-xs text-[var(--ink-muted)]">
                  Stok Accurate: Jogja {formatNumber(editingItem.item.jogja_stock)} • Semarang{' '}
                  {formatNumber(editingItem.item.semarang_stock)} • Total{' '}
                  <span className="font-bold text-[var(--ink-primary)]">
                    {formatNumber(editingItem.item.total_stock)} Pcs
                  </span>
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup dialog"
                onClick={() => setEditingItem(null)}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {editingItem.item.analytics_synced_at && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs">
                <div>
                  <p className="font-bold text-[var(--brand-700)]">
                    Saran Rumus Accurate: {MOVE_TYPE_META[editingItem.formulaRec.moveType].label}
                  </p>
                  <p className="tabular-nums text-[11px] text-emerald-800">
                    Min Jogja {formatNumber(editingItem.formulaRec.jogjaMin)} · Min Semarang{' '}
                    {formatNumber(editingItem.formulaRec.semarangMin)} (MAX{' '}
                    {formatNumber(editingItem.formulaRec.maxRate)}/bln · Rata2{' '}
                    {formatNumber(editingItem.item.avg_monthly_out)}/bln)
                  </p>
                  <p className="tabular-nums text-[10px] text-emerald-700">
                    Pembanding Buffer: Rata2 ({formatNumber(editingItem.formulaRec.jogjaMinFromAvg)}/
                    {formatNumber(editingItem.formulaRec.smgMinFromAvg)}) • MAX (
                    {formatNumber(editingItem.formulaRec.jogjaMinFromMax)}/
                    {formatNumber(editingItem.formulaRec.smgMinFromMax)})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditMoveType(editingItem.formulaRec.moveType);
                    setEditJogjaMin(editingItem.formulaRec.jogjaMin);
                    setEditSmgMin(editingItem.formulaRec.semarangMin);
                    setEditLockedManual(false);
                  }}
                  className="rounded-xl bg-white px-2.5 py-1.5 text-[11px] font-bold text-[var(--brand-700)] shadow-xs ring-1 ring-emerald-200 hover:bg-emerald-100"
                >
                  Isi dari Accurate
                </button>
              </div>
            )}

            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-[var(--ink-primary)]">
                Identifikasi Pergerakan Barang
              </span>
              <select
                value={editMoveType}
                onChange={(e) => setEditMoveType(e.target.value as StockMoveType)}
                className="min-h-11 w-full rounded-xl border border-[var(--border-subtle)] bg-white px-3 text-sm font-medium text-[var(--ink-primary)]"
              >
                {ORDERED_MOVE_TYPES.map((k) => (
                  <option key={k} value={k}>
                    {MOVE_TYPE_META[k].label}
                  </option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-[var(--ink-primary)]">
                  Minimum Stok Jogja (Pcs)
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatDotInput(editJogjaMin)}
                  onChange={(e) => setEditJogjaMin(parseDigits(e.target.value))}
                  className="tabular-nums min-h-11 w-full rounded-xl border border-[var(--border-subtle)] bg-white px-3 text-sm font-bold text-[var(--ink-primary)]"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-[var(--ink-primary)]">
                  Minimum Stok Semarang (Pcs)
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatDotInput(editSmgMin)}
                  onChange={(e) => setEditSmgMin(parseDigits(e.target.value))}
                  className="tabular-nums min-h-11 w-full rounded-xl border border-[var(--border-subtle)] bg-white px-3 text-sm font-bold text-[var(--ink-primary)]"
                />
              </label>
            </div>

            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/60 p-3 text-xs text-[var(--ink-secondary)]">
              <p>
                Total Minimum Gabungan otomatis:{' '}
                <span className="tabular-nums font-bold text-[var(--ink-primary)]">
                  {formatNumber(editJogjaMin + editSmgMin)} Pcs
                </span>
                . Set ke <span className="font-bold">0</span> jika tidak dipantau notifikasinya.
              </p>
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] px-3 py-2.5 text-xs">
              <input
                type="checkbox"
                checked={editLockedManual}
                onChange={(e) => setEditLockedManual(e.target.checked)}
                className="h-4 w-4 accent-[var(--brand-700)]"
              />
              <span className="flex items-center gap-1.5 font-semibold text-[var(--ink-primary)]">
                {editLockedManual ? (
                  <Lock className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                ) : (
                  <Unlock className="h-3.5 w-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                )}
                Kunci manual (jangan ditimpa rumus otomatis Accurate)
              </span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="min-h-10 rounded-xl border border-[var(--border-subtle)] bg-white px-4 text-xs font-semibold text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingItem}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[var(--brand-700)] px-4 text-xs font-bold text-white shadow-xs transition hover:bg-[var(--brand-800)] disabled:opacity-50"
              >
                {savingItem ? 'Menyimpan...' : 'Simpan Pengaturan'}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </div>
  );
}

export { ShoppingCart, Warehouse };
