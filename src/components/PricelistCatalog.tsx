import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Calculator, Check, ChevronRight, Copy, Pencil, Search, X } from 'lucide-react';
import type { PricelistPayload, PricelistProduct } from '../types/pricing';
import { fallbackPermissionsForRole } from '../services/pricelistService';
import {
  JASA_SCREEN_MAX_EXCLUSIVE_QTY,
  calculateOrderSimulation,
  ceilRupiah,
  formatHppSourceLabel,
  formatNumber,
  formatRupiah,
  formatWhatsAppQuote,
  pickTierForQty,
} from '../utils/pricing';

interface PricelistCatalogProps {
  payload: PricelistPayload;
  onNotify: (message: string) => void;
  onRequestHppEdit?: (product: PricelistProduct) => void;
}

const MOBILE_MQ = '(max-width: 639px)';

function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia(MOBILE_MQ).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia(MOBILE_MQ);
    const update = () => setIsMobile(mq.matches);
    update();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', update);
      return () => mq.removeEventListener('change', update);
    }
    mq.addListener(update);
    return () => mq.removeListener(update);
  }, []);

  return isMobile;
}

function getLowestSellPrice(
  product: PricelistProduct,
  canViewSales: boolean,
  canViewCrm: boolean
): number | null {
  const vals = product.tiers
    .map((t) => (canViewSales ? t.harga_sales : canViewCrm ? t.harga_crm : null))
    .filter((v): v is number => v !== null && v > 0);
  if (vals.length === 0) return null;
  return Math.min(...vals);
}

export function PricelistCatalog({
  payload,
  onNotify,
  onRequestHppEdit,
}: PricelistCatalogProps) {
  const isMobile = useIsMobile();
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [onlyMissingHpp, setOnlyMissingHpp] = useState(false);
  const [simQty, setSimQty] = useState<number>(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [popupProductId, setPopupProductId] = useState<string | null>(null);
  const [popupCopyPromptChannel, setPopupCopyPromptChannel] = useState<'CRM' | 'SALES' | null>(null);
  const [copyChoiceTarget, setCopyChoiceTarget] = useState<{
    product: PricelistProduct;
    channel: 'CRM' | 'SALES';
  } | null>(null);

  const searchInputId = useId();
  const simQtyId = useId();
  const popupSimQtyId = useId();
  const mobileCategoryId = useId();
  const tableCaptionId = useId();
  const popupTitleId = useId();
  const copyChoiceTitleId = useId();
  const popupDialogRef = useRef<HTMLDialogElement>(null);
  const copyDialogRef = useRef<HTMLDialogElement>(null);

  const perms = payload.permissions ?? fallbackPermissionsForRole(payload.role);
  const canViewHpp = perms.can_view_hpp;
  const canEditHpp = perms.can_edit_hpp;
  const canViewCrm = perms.can_view_crm_price;
  const canViewSales = perms.can_view_sales_price;
  const showDualChannels = canViewCrm && canViewSales;
  const parsedSimQty = Math.max(0, simQty);
  const jasaScreenRp = Math.max(0, Number(payload.jasa_screen_rp ?? 60000) || 0);
  const isUnderScreenThreshold =
    parsedSimQty > 0 && parsedSimQty < JASA_SCREEN_MAX_EXCLUSIVE_QTY && jasaScreenRp > 0;

  const filteredProducts = useMemo(() => {
    const keywords = query.trim().toUpperCase().split(/\s+/).filter(Boolean);
    return payload.products.filter((p) => {
      if (selectedCategory !== 'ALL' && p.category_id !== selectedCategory) return false;
      if (canViewHpp && onlyMissingHpp && (p.hpp_beli ?? 0) > 0) return false;
      if (keywords.length === 0) return true;
      const haystack = `${p.kode_barang} ${p.nama_produk} ${p.category_name}`.toUpperCase();
      return keywords.every((kw) => haystack.includes(kw));
    });
  }, [payload.products, query, selectedCategory, canViewHpp, onlyMissingHpp]);

  const activePopupProduct = useMemo(
    () => (popupProductId ? payload.products.find((p) => p.id === popupProductId) ?? null : null),
    [payload.products, popupProductId]
  );

  useEffect(() => {
    if (!isMobile && popupProductId !== null) {
      setPopupProductId(null);
    }
  }, [isMobile, popupProductId]);

  useEffect(() => {
    const dialog = popupDialogRef.current;
    if (!dialog) return;

    if (activePopupProduct && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    } else if (!activePopupProduct && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
  }, [activePopupProduct]);

  useEffect(() => {
    const dialog = popupDialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      setPopupProductId(null);
      setPopupCopyPromptChannel(null);
    };
    dialog.addEventListener('close', handleClose);

    // Fallback light-dismiss for browsers without native <dialog closedby="any"> (e.g. Safari)
    let cleanupOutside: (() => void) | undefined;
    if (typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const isOutside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      const onPointerDown = (e: PointerEvent) => {
        pressedOutside = isOutside(e);
      };
      const onPointerUp = (e: PointerEvent) => {
        if (pressedOutside && isOutside(e)) dialog.close();
      };
      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
      cleanupOutside = () => {
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      };
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      cleanupOutside?.();
    };
  }, [isMobile]);

  useEffect(() => {
    setPopupCopyPromptChannel(null);
  }, [popupProductId]);

  useEffect(() => {
    const dialog = copyDialogRef.current;
    if (!dialog) return;
    const isCurrentlyOpen = dialog.open || dialog.hasAttribute('open');
    if (copyChoiceTarget && !isCurrentlyOpen) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    } else if (!copyChoiceTarget && isCurrentlyOpen) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
  }, [copyChoiceTarget]);

  useEffect(() => {
    const dialog = copyDialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = '';
      setCopyChoiceTarget(null);
    };
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, []);

  function handleSimQtyChange(e: ChangeEvent<HTMLInputElement>) {
    const el = e.currentTarget;
    const rawValue = el.value;
    const selectionEnd = el.selectionStart ?? rawValue.length;
    const digitsBeforeCursor = rawValue.slice(0, selectionEnd).replace(/[^0-9]/g, '').length;
    const allDigits = rawValue.replace(/[^0-9]/g, '').slice(0, 9);
    const nextQty = allDigits === '' ? 0 : Number(allDigits);
    setSimQty(nextQty);

    if (nextQty > 0 && typeof requestAnimationFrame === 'function') {
      const nextFormatted = formatNumber(nextQty);
      requestAnimationFrame(() => {
        if (document.activeElement !== el) return;
        let seenDigits = 0;
        let pos = nextFormatted.length;
        for (let i = 0; i < nextFormatted.length; i += 1) {
          if (seenDigits === digitsBeforeCursor) {
            pos = i;
            break;
          }
          if (/[0-9]/.test(nextFormatted[i])) seenDigits += 1;
        }
        try {
          el.setSelectionRange(pos, pos);
        } catch {
          // Ignore inputs that disallow selection range updates
        }
      });
    }
  }

  function getSimulationSummary(product: PricelistProduct) {
    if (parsedSimQty <= 0) {
      return { crmPick: null, slsPick: null, singlePick: null };
    }
    const crmPick = canViewCrm ? pickTierForQty(product.tiers, parsedSimQty, 'CRM') : null;
    const slsPick = canViewSales ? pickTierForQty(product.tiers, parsedSimQty, 'SALES') : null;
    const singlePick = canViewCrm && !canViewSales ? crmPick : slsPick;
    return { crmPick, slsPick, singlePick };
  }

  async function executeCopyQuote(
    product: PricelistProduct,
    channel: 'CRM' | 'SALES',
    mode: 'CETAK' | 'POLOS'
  ) {
    const text = formatWhatsAppQuote(product, channel, parsedSimQty, {
      jasaScreenRp,
      mode,
    });
    const modeLabel = mode === 'POLOS' ? 'Barang Polos' : 'Cetak';
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(`${product.id}-${channel}`);
      setCopyChoiceTarget(null);
      setPopupCopyPromptChannel(null);
      onNotify(
        parsedSimQty > 0
          ? `Penawaran ${modeLabel} ${product.nama_produk} (${formatNumber(parsedSimQty)} ${product.satuan} • ${channel}) disalin.`
          : `Daftar harga ${modeLabel} ${product.nama_produk} (${channel}) disalin.`
      );
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      onNotify('Gagal menyalin ke clipboard — izinkan akses clipboard di browser.');
    }
  }

  async function handleCopyQuote(
    product: PricelistProduct,
    channel: 'CRM' | 'SALES',
    explicitMode?: 'CETAK' | 'POLOS'
  ) {
    if (explicitMode) {
      await executeCopyQuote(product, channel, explicitMode);
      return;
    }

    const hasCetak = product.tiers.some((t) => {
      const val = channel === 'CRM' ? t.harga_crm : t.harga_sales;
      return val !== null && val > 0;
    });
    const polosPrice =
      channel === 'CRM' ? (product.polos_harga_crm ?? null) : (product.polos_harga_sales ?? null);
    const hasPolos = polosPrice !== null && polosPrice > 0;

    if (hasCetak && hasPolos) {
      if (popupProductId === product.id) {
        setPopupCopyPromptChannel(channel);
      } else {
        setCopyChoiceTarget({ product, channel });
      }
      return;
    }

    await executeCopyQuote(product, channel, hasPolos && !hasCetak ? 'POLOS' : 'CETAK');
  }

  const catalogHeading =
    canViewHpp && perms.can_manage_team
      ? 'Daftar Harga 9 Tier'
      : canViewHpp
        ? `${perms.label} — Pricelist & HPP`
        : canViewCrm && !canViewSales
          ? 'Pricelist Resmi CRM'
          : 'Pricelist Resmi Sales';

  return (
    <section aria-labelledby="catalog-heading" className="space-y-4">
      <div
        className={`apple-card flex flex-col gap-3.5 ${
          isMobile ? 'p-4' : 'p-5 lg:flex-row lg:items-end lg:justify-between'
        }`}
      >
        <div>
          <h2
            id="catalog-heading"
            className="text-xl font-bold tracking-[-0.02em] text-[var(--ink-primary)]"
          >
            {catalogHeading}
          </h2>
          <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
            {formatNumber(filteredProducts.length)} dari {formatNumber(payload.products.length)} produk •{' '}
            {formatNumber(payload.tiers.length)} tier kuantitas
          </p>
        </div>

        {isMobile ? (
          /* Mode 2 Mobile: Search + 1 baris sejajar (Dropdown Kategori + Simulasi Qty bertitik) */
          <div role="search" className="space-y-2.5">
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
                aria-hidden="true"
              />
              <input
                id={searchInputId}
                type="search"
                aria-label="Cari Produk atau Kode Barang"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="Cari nama produk atau kode"
                className="min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] py-2 pr-3 pl-9 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:bg-white"
              />
            </div>

            <div className="grid grid-cols-2 items-stretch gap-2">
              <div className="min-w-0">
                <label htmlFor={mobileCategoryId} className="visually-hidden">
                  Filter kategori produk
                </label>
                <select
                  id={mobileCategoryId}
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value)}
                  className="min-h-10 w-full min-w-0 truncate rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] px-2.5 py-2 font-semibold text-[var(--ink-primary)] focus:bg-white"
                >
                  <option value="ALL">Semua Kategori</option>
                  {payload.categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex min-h-10 min-w-0 items-center justify-between gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] px-2.5 py-1.5 focus-within:border-[var(--brand-700)] focus-within:bg-white">
                <label
                  htmlFor={simQtyId}
                  className="shrink-0 text-[11px] font-semibold text-[var(--ink-muted)]"
                >
                  Simulasi Qty
                </label>
                <input
                  id={simQtyId}
                  type="text"
                  inputMode="numeric"
                  size={1}
                  value={formatNumber(simQty)}
                  onFocus={(e) => {
                    if (simQty === 0) e.target.select();
                  }}
                  onChange={handleSimQtyChange}
                  placeholder="0"
                  className="tabular-nums min-w-0 w-full flex-1 bg-transparent text-right text-sm font-bold text-[var(--ink-primary)] focus:outline-none"
                />
              </div>
            </div>

            {canViewHpp && (
              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] px-3 py-2 text-xs font-medium text-[var(--ink-secondary)]">
                <span>Tampilkan HPP Belum Diisi Saja</span>
                <input
                  type="checkbox"
                  checked={onlyMissingHpp}
                  onChange={(e) => setOnlyMissingHpp(e.target.checked)}
                  className="h-4 w-4 accent-[var(--brand-700)]"
                />
              </label>
            )}
          </div>
        ) : (
          /* Tablet & Laptop Controls */
          <div role="search" className="flex w-full flex-col gap-3 sm:flex-row sm:items-end lg:w-auto">
            <div className="w-full min-w-0 sm:min-w-60 sm:flex-1">
              <label
                htmlFor={searchInputId}
                className="mb-1.5 block text-[11px] font-semibold text-[var(--ink-muted)]"
              >
                Cari Produk atau Kode Barang
              </label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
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
                  placeholder="Cari nama produk atau kode"
                  className="min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] py-2 pr-3 pl-9 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:bg-white"
                />
              </div>
            </div>

            <div className="w-full sm:w-44">
              <label
                htmlFor={simQtyId}
                className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold text-[var(--ink-muted)]"
              >
                <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
                Simulasi Qty
              </label>
              <input
                id={simQtyId}
                type="text"
                inputMode="numeric"
                value={formatNumber(simQty)}
                onFocus={(e) => {
                  if (simQty === 0) e.target.select();
                }}
                onChange={handleSimQtyChange}
                placeholder="0"
                className="tabular-nums min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] px-3 py-2 text-right text-sm font-semibold text-[var(--ink-primary)] focus:bg-white"
              />
            </div>
          </div>
        )}
      </div>

      {/* Filter Kategori Pills khusus Tablet & Laptop */}
      {!isMobile && (
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Filter kategori produk"
        >
          <button
            type="button"
            onClick={() => setSelectedCategory('ALL')}
            aria-pressed={selectedCategory === 'ALL'}
            className={`min-h-8 rounded-full px-3.5 py-1 text-xs font-medium transition ${
              selectedCategory === 'ALL'
                ? 'bg-[var(--ink-primary)] text-white'
                : 'border border-[var(--border-subtle)] bg-white text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            Semua
          </button>
          {payload.categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategory(cat.id)}
              aria-pressed={selectedCategory === cat.id}
              className={`min-h-8 rounded-full px-3.5 py-1 text-xs font-medium transition ${
                selectedCategory === cat.id
                  ? 'bg-[var(--ink-primary)] text-white'
                  : 'border border-[var(--border-subtle)] bg-white text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              {cat.name}
            </button>
          ))}

          {canViewHpp && (
            <label className="ml-auto flex cursor-pointer items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-white px-3.5 py-1 text-xs font-medium text-[var(--ink-secondary)]">
              <input
                type="checkbox"
                checked={onlyMissingHpp}
                onChange={(e) => setOnlyMissingHpp(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--brand-700)]"
              />
              HPP Belum Diisi Saja
            </label>
          )}
        </div>
      )}

      {/* Daftar Produk (Kosong / Mobile Ringkas / Tabel Tablet & Laptop) */}
      {filteredProducts.length === 0 ? (
        <div className="apple-card p-12 text-center">
          <p className="text-sm font-semibold text-[var(--ink-primary)]">
            Belum ada produk ditampilkan
          </p>
          <p className="mt-1 text-xs text-[var(--ink-muted)]">
            {payload.products.length === 0
              ? 'Tambahkan produk lewat menu Master Produk atau tarik data lewat Import / Sync Accurate.'
              : 'Coba kata kunci lain atau pilih kategori Semua.'}
          </p>
        </div>
      ) : isMobile ? (
        <div className="space-y-2" aria-label="Daftar produk ringkas mobile">
          {filteredProducts.map((product) => {
            const hppKosong = canViewHpp && (product.hpp_beli ?? 0) <= 0;
            const hppSourceLabel = canViewHpp ? formatHppSourceLabel(product.hpp_source) : null;
            const marketAdj = product.penyesuaian_pasar_rp ?? 0;
            const nilaiSatuan = ceilRupiah(product.nilai_satuan_accurate ?? 0);
            const polosCrm = product.polos_harga_crm ?? null;
            const polosSls = product.polos_harga_sales ?? null;
            const polosSingle = canViewCrm && !canViewSales ? polosCrm : polosSls;
            const hasPolosPrice =
              (canViewCrm && polosCrm !== null && polosCrm > 0) ||
              (canViewSales && polosSls !== null && polosSls > 0);
            const { crmPick, slsPick, singlePick } = getSimulationSummary(product);
            const minPrice = getLowestSellPrice(product, canViewSales, canViewCrm);

            return (
              <button
                key={product.id}
                type="button"
                onClick={() => setPopupProductId(product.id)}
                className="apple-card flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition active:scale-[0.99] hover:border-black/20"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="truncate text-sm font-bold text-[var(--ink-primary)]">
                    {product.nama_produk}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--ink-muted)]">
                    <span className="font-mono-code rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--ink-secondary)]">
                      {product.kode_barang}
                    </span>
                    <span>{product.category_name}</span>
                    {hppKosong && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-900">
                        HPP Belum Diisi
                      </span>
                    )}
                  </div>
                  {canViewHpp && !hppKosong && (
                    <div className="tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--ink-secondary)]">
                      <span>
                        Beli: <strong className="text-[var(--ink-primary)]">{formatNumber(product.hpp_beli)}</strong>
                        {hppSourceLabel ? ` (${hppSourceLabel})` : ''}
                      </span>
                      {nilaiSatuan > 0 && (
                        <span>
                          Stn: <strong className="text-slate-700">{formatRupiah(nilaiSatuan)}</strong>
                        </span>
                      )}
                      {marketAdj !== 0 && (
                        <span className="font-semibold text-amber-700">
                          {marketAdj > 0 ? `+${formatNumber(marketAdj)}` : formatNumber(marketAdj)} pasar
                        </span>
                      )}
                      <span>
                        Efektif: <strong className="text-[var(--danger-600)]">{formatNumber(product.hpp_efektif)}</strong>
                      </span>
                    </div>
                  )}
                  {hasPolosPrice && (
                    <div className="tabular-nums text-[11px] font-semibold text-sky-700">
                      {showDualChannels ? (
                        <>
                          Polos: {polosCrm ? `CRM ${formatNumber(polosCrm)}` : ''}
                          {polosCrm && polosSls ? ' • ' : ''}
                          {polosSls ? `SLS ${formatNumber(polosSls)}` : ''}
                        </>
                      ) : (
                        <>Barang Polos: {formatRupiah(polosSingle)}</>
                      )}
                    </div>
                  )}
                </div>

                <div className="tabular-nums flex shrink-0 items-center gap-2 text-right">
                  {parsedSimQty > 0 ? (
                    showDualChannels ? (
                      <div className="space-y-0.5 leading-tight">
                        {crmPick && (
                          <div className="text-xs font-bold text-blue-700">
                            CRM:{' '}
                            {formatRupiah(
                              calculateOrderSimulation({
                                unitPrice: crmPick.unitPrice,
                                qty: parsedSimQty,
                                jasaScreenRp,
                              }).total
                            )}
                          </div>
                        )}
                        {slsPick && (
                          <div className="text-xs font-bold text-[var(--brand-700)]">
                            SLS:{' '}
                            {formatRupiah(
                              calculateOrderSimulation({
                                unitPrice: slsPick.unitPrice,
                                qty: parsedSimQty,
                                jasaScreenRp,
                              }).total
                            )}
                          </div>
                        )}
                        {(slsPick || crmPick) ? (
                          <div className="text-[11px] text-[var(--ink-muted)]">
                            Tier {(slsPick ?? crmPick)!.tier.label}
                            {isUnderScreenThreshold ? ` • +Screen ${formatRupiah(jasaScreenRp)}` : ''}
                          </div>
                        ) : (
                          <div className="text-xs text-[var(--ink-muted)]">—</div>
                        )}
                      </div>
                    ) : singlePick ? (
                      <div className="leading-tight">
                        <div className="text-xs font-bold text-[var(--brand-700)]">
                          {formatRupiah(
                            calculateOrderSimulation({
                              unitPrice: singlePick.unitPrice,
                              qty: parsedSimQty,
                              jasaScreenRp,
                            }).total
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--ink-muted)]">
                          @{formatNumber(singlePick.unitPrice)} ({singlePick.tier.label})
                          {isUnderScreenThreshold ? ` +Screen ${formatNumber(jasaScreenRp)}` : ''}
                        </div>
                      </div>
                    ) : (
                      <span className="text-xs text-[var(--ink-muted)]">—</span>
                    )
                  ) : (
                    <div className="leading-tight">
                      <div className="text-xs font-semibold text-[var(--ink-primary)]">
                        {minPrice !== null ? `Mulai ${formatRupiah(minPrice)}` : 'Belum diatur'}
                      </div>
                      <div className="text-[11px] font-semibold text-[var(--brand-700)]">
                        Lihat 9 tier
                      </div>
                    </div>
                  )}
                  <ChevronRight className="h-4 w-4 text-[var(--ink-muted)]" aria-hidden="true" />
                </div>
              </button>
            );
          })}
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
              Daftar harga produk Eternal berdasarkan 9 tier kuantitas
            </caption>
            <thead>
              <tr>
                <th scope="col">Produk &amp; Kategori</th>
                {canViewHpp && (
                  <>
                    <th scope="col">HPP Beli</th>
                    <th scope="col">Nilai Satuan</th>
                    <th scope="col">Pengaman Harga</th>
                    <th scope="col">HPP Efektif</th>
                  </>
                )}
                <th scope="col">Barang Polos</th>
                {payload.tiers.map((tier) => (
                  <th key={tier.id} scope="col">
                    {tier.label}
                  </th>
                ))}
                <th scope="col">
                  {parsedSimQty > 0 ? `Estimasi (${formatNumber(parsedSimQty)} pcs)` : 'Estimasi'}
                </th>
                <th scope="col" className="text-center">
                  Aksi
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredProducts.map((product) => {
                const hppKosong = canViewHpp && (product.hpp_beli ?? 0) <= 0;
                const hppSourceLabel = canViewHpp ? formatHppSourceLabel(product.hpp_source) : null;
                const { crmPick, slsPick, singlePick } = getSimulationSummary(product);
                const marketAdj = product.penyesuaian_pasar_rp ?? 0;
                const nilaiSatuan = ceilRupiah(product.nilai_satuan_accurate ?? 0);
                const polosMargin = product.polos_margin_rp ?? null;
                const polosCrm = product.polos_harga_crm ?? null;
                const polosSls = product.polos_harga_sales ?? null;
                const polosSingle = canViewCrm && !canViewSales ? polosCrm : polosSls;

                return (
                  <tr key={product.id}>
                    <th scope="row">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-sm font-bold text-[var(--ink-primary)]">
                          {product.nama_produk}
                        </span>
                        <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--ink-muted)]">
                          <span className="font-mono-code rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--ink-secondary)]">
                            {product.kode_barang}
                          </span>
                          <span>{product.category_name}</span>
                          {hppKosong && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-900">
                              HPP Belum Diisi
                            </span>
                          )}
                        </div>
                      </div>
                    </th>

                    {canViewHpp && (
                      <>
                        <td data-label="HPP Beli" className="font-semibold text-[var(--ink-primary)]">
                          <div>{formatNumber(product.hpp_beli)}</div>
                          {!hppKosong && hppSourceLabel && (
                            <div className="text-[10px] font-medium text-[var(--ink-muted)]">
                              {hppSourceLabel}
                            </div>
                          )}
                          {marketAdj !== 0 && (
                            <div className="text-[10px] font-bold text-amber-700">
                              {marketAdj > 0 ? `+${formatNumber(marketAdj)}` : formatNumber(marketAdj)} pasar
                            </div>
                          )}
                        </td>
                        <td data-label="Nilai Satuan" className="font-medium text-slate-700">
                          {nilaiSatuan > 0 ? formatRupiah(nilaiSatuan) : '—'}
                        </td>
                        <td data-label="Pengaman Harga" className="text-[var(--ink-secondary)]">
                          +{formatNumber(product.ongkir_efektif_rp)}
                          {product.ongkir_override_rp !== null && (
                            <span className="ml-1 text-[10px] font-bold text-amber-700">(khusus)</span>
                          )}
                        </td>
                        <td
                          data-label="HPP Efektif"
                          className="font-bold text-[var(--danger-600)]"
                        >
                          {formatNumber(product.hpp_efektif)}
                        </td>
                      </>
                    )}

                    <td data-label="Barang Polos">
                      {canViewHpp || showDualChannels ? (
                        polosMargin === null ? (
                          <span className="text-xs text-[var(--ink-muted)]" title="Margin barang polos belum diatur">
                            —
                          </span>
                        ) : (product.hpp_beli ?? 0) + marketAdj <= 0 ? (
                          <span className="text-xs text-[var(--ink-muted)]">
                            +{formatNumber(polosMargin)}
                          </span>
                        ) : (
                          <div className="flex flex-col items-end leading-tight">
                            {canViewCrm && (
                              <span className="text-xs font-bold text-blue-700">
                                CRM: {formatNumber(polosCrm)}
                              </span>
                            )}
                            {canViewSales && (
                              <span className="text-xs font-bold text-[var(--brand-700)]">
                                SLS: {formatNumber(polosSls)}
                              </span>
                            )}
                            {canViewHpp && (
                              <span className="text-[10px] text-[var(--ink-muted)]">
                                Mrg +{formatNumber(polosMargin)}
                              </span>
                            )}
                          </div>
                        )
                      ) : (
                        <span className="font-bold text-[var(--ink-primary)]">
                          {polosSingle !== null && polosSingle > 0 ? formatRupiah(polosSingle) : '—'}
                        </span>
                      )}
                    </td>

                    {product.tiers.map((tier) => {
                      if (canViewHpp || showDualChannels) {
                        const unsetMargin = tier.margin_rp === null;
                        return (
                          <td key={tier.tier_id} data-label={tier.label}>
                            {unsetMargin ? (
                              <span className="text-xs text-[var(--ink-muted)]" title="Margin tier belum diatur">
                                Belum diatur
                              </span>
                            ) : (product.hpp_beli ?? 0) + marketAdj <= 0 ? (
                              <span className="text-xs text-[var(--ink-muted)]">
                                +{formatNumber(tier.margin_rp)}
                              </span>
                            ) : (
                              <div className="flex flex-col items-end leading-tight">
                                {canViewCrm && (
                                  <span className="text-xs font-bold text-blue-700">
                                    CRM: {formatNumber(tier.harga_crm)}
                                  </span>
                                )}
                                {canViewSales && (
                                  <span className="text-xs font-bold text-[var(--brand-700)]">
                                    SLS: {formatNumber(tier.harga_sales)}
                                  </span>
                                )}
                                {canViewHpp && (
                                  <span className="text-[10px] text-[var(--ink-muted)]">
                                    Mrg +{formatNumber(tier.margin_rp)}
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                        );
                      }

                      const price = canViewCrm ? tier.harga_crm : canViewSales ? tier.harga_sales : null;
                      return (
                        <td
                          key={tier.tier_id}
                          data-label={tier.label}
                          className="font-bold text-[var(--ink-primary)]"
                        >
                          {price !== null ? formatRupiah(price) : '—'}
                        </td>
                      );
                    })}

                    <td data-label={parsedSimQty > 0 ? `Estimasi (${formatNumber(parsedSimQty)})` : 'Estimasi'}>
                      {parsedSimQty > 0 ? (
                        showDualChannels ? (
                          crmPick || slsPick || polosCrm || polosSls ? (
                            <div className="flex flex-col items-end gap-0.5 leading-tight">
                              {crmPick && (
                                <span className="text-xs font-bold text-blue-700">
                                  CRM:{' '}
                                  {formatRupiah(
                                    calculateOrderSimulation({
                                      unitPrice: crmPick.unitPrice,
                                      qty: parsedSimQty,
                                      jasaScreenRp,
                                    }).total
                                  )}{' '}
                                  (@{formatNumber(crmPick.unitPrice)})
                                </span>
                              )}
                              {slsPick && (
                                <span className="text-xs font-bold text-[var(--brand-700)]">
                                  SLS:{' '}
                                  {formatRupiah(
                                    calculateOrderSimulation({
                                      unitPrice: slsPick.unitPrice,
                                      qty: parsedSimQty,
                                      jasaScreenRp,
                                    }).total
                                  )}{' '}
                                  (@{formatNumber(slsPick.unitPrice)})
                                </span>
                              )}
                              {(slsPick || crmPick) && (
                                <span className="text-[10px] text-[var(--ink-muted)]">
                                  Tier {(slsPick ?? crmPick)!.tier.label}
                                  {isUnderScreenThreshold
                                    ? ` • +Screen ${formatRupiah(jasaScreenRp)}`
                                    : ''}
                                </span>
                              )}
                              {(polosCrm || polosSls) && (
                                <span className="text-[10px] font-semibold text-sky-700">
                                  Polos:{' '}
                                  {polosCrm ? `C ${formatRupiah(polosCrm * parsedSimQty)}` : ''}
                                  {polosCrm && polosSls ? ' / ' : ''}
                                  {polosSls ? `S ${formatRupiah(polosSls * parsedSimQty)}` : ''}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-[var(--ink-muted)]">—</span>
                          )
                        ) : singlePick || (polosSingle !== null && polosSingle > 0) ? (
                          <div className="flex flex-col items-end leading-tight">
                            {singlePick && (() => {
                              const sim = calculateOrderSimulation({
                                unitPrice: singlePick.unitPrice,
                                qty: parsedSimQty,
                                jasaScreenRp,
                              });
                              return (
                                <>
                                  <span className="font-bold text-[var(--brand-700)]">
                                    {formatRupiah(sim.total)}
                                  </span>
                                  <span className="text-[11px] text-[var(--ink-muted)]">
                                    @{formatNumber(singlePick.unitPrice)} ({singlePick.tier.label})
                                  </span>
                                  {sim.jasaScreenFee > 0 && (
                                    <span className="text-[10px] font-semibold text-amber-800">
                                      +Screen {formatRupiah(sim.jasaScreenFee)}
                                    </span>
                                  )}
                                </>
                              );
                            })()}
                            {polosSingle !== null && polosSingle > 0 && (
                              <span className="text-[11px] font-semibold text-sky-700">
                                Polos: {formatRupiah(polosSingle * parsedSimQty)} (@
                                {formatNumber(polosSingle)})
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-[var(--ink-muted)]">—</span>
                        )
                      ) : (
                        <span className="text-xs text-[var(--ink-muted)]">—</span>
                      )}
                    </td>

                    <td data-label="Aksi">
                      <div className="flex items-center justify-end gap-1.5">
                        {showDualChannels ? (
                          <>
                            <button
                              type="button"
                              onClick={() => handleCopyQuote(product, 'SALES')}
                              className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-white px-2.5 py-1 text-xs font-semibold text-[var(--brand-700)] hover:bg-[var(--brand-50)]"
                              title="Salin daftar harga Sales untuk WhatsApp"
                            >
                              {copiedId === `${product.id}-SALES` ? (
                                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              SLS
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyQuote(product, 'CRM')}
                              className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-white px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50"
                              title="Salin daftar harga CRM untuk WhatsApp"
                            >
                              {copiedId === `${product.id}-CRM` ? (
                                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              CRM
                            </button>
                            {canEditHpp && onRequestHppEdit && (
                              <button
                                type="button"
                                onClick={() => onRequestHppEdit(product)}
                                className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-white px-2.5 py-1 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                                title={`Edit produk & HPP ${product.nama_produk}`}
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                Edit
                              </button>
                            )}
                          </>
                        ) : canViewCrm || canViewSales ? (
                          <button
                            type="button"
                            onClick={() =>
                              handleCopyQuote(product, canViewCrm && !canViewSales ? 'CRM' : 'SALES')
                            }
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[var(--brand-700)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--brand-600)]"
                          >
                            {copiedId === `${product.id}-${canViewCrm && !canViewSales ? 'CRM' : 'SALES'}` ? (
                              <>
                                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                Tersalin
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                                Salin WA
                              </>
                            )}
                          </button>
                        ) : (
                          <span className="text-xs text-[var(--ink-muted)]">—</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Popup Rincian 9 Tier khusus Mobile (< 640px) */}
      {isMobile && (
        <dialog
          ref={popupDialogRef}
          aria-labelledby={popupTitleId}
          {...({ closedby: 'any' } as Record<string, string>)}
        >
          {activePopupProduct && (() => {
            const p = activePopupProduct;
            const hppKosong = canViewHpp && (p.hpp_beli ?? 0) <= 0;
            const hppSourceLabel = canViewHpp ? formatHppSourceLabel(p.hpp_source) : null;
            const marketAdj = p.penyesuaian_pasar_rp ?? 0;
            const nilaiSatuan = ceilRupiah(p.nilai_satuan_accurate ?? 0);
            const polosMargin = p.polos_margin_rp ?? null;
            const polosCrm = p.polos_harga_crm ?? null;
            const polosSls = p.polos_harga_sales ?? null;
            const polosSingle = canViewCrm && !canViewSales ? polosCrm : polosSls;
            const hasPolos =
              (canViewCrm && polosCrm !== null && polosCrm > 0) ||
              (canViewSales && polosSls !== null && polosSls > 0);
            const { crmPick, slsPick, singlePick } = getSimulationSummary(p);
            const activeMinQty = (slsPick ?? crmPick ?? singlePick)?.tier.min_qty ?? null;

            return (
              <div className="p-4 space-y-3.5">
                {/* Popup Header */}
                <div className="flex items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
                  <div className="min-w-0">
                    <h2
                      id={popupTitleId}
                      className="text-base font-bold leading-snug text-[var(--ink-primary)]"
                    >
                      {p.nama_produk}
                    </h2>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[var(--ink-muted)]">
                      <span className="font-mono-code rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--ink-secondary)]">
                        {p.kode_barang}
                      </span>
                      <span>{p.category_name}</span>
                      {hppKosong && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-900">
                          HPP Belum Diisi
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPopupProductId(null)}
                    aria-label="Tutup rincian produk"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-track)]"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                {/* Strip HPP Lengkap (HPP Asli Pembelian/Manual, Pasar, Pengaman Harga, HPP Efektif) untuk Admin & Kepala Penjualan */}
                {canViewHpp && (
                  <div className="tabular-nums rounded-2xl border border-amber-200 bg-[var(--warn-50)] px-3 py-2.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--warn-700)]">Rincian HPP</span>
                      {!hppKosong && hppSourceLabel && (
                        <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-secondary)] border border-amber-200">
                          Sumber: {hppSourceLabel}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <div className="text-[11px] text-[var(--ink-muted)]">HPP Beli</div>
                        <div className="font-bold text-[var(--ink-primary)]">
                          {formatNumber(p.hpp_beli)}
                        </div>
                        {marketAdj !== 0 && (
                          <div className="text-[10px] font-bold text-amber-700">
                            {marketAdj > 0 ? `+${formatNumber(marketAdj)}` : formatNumber(marketAdj)} pasar
                          </div>
                        )}
                      </div>
                      <div>
                        <div className="text-[11px] text-[var(--ink-muted)]">Nilai Satuan</div>
                        <div className="font-bold text-slate-700">
                          {nilaiSatuan > 0 ? formatRupiah(nilaiSatuan) : '—'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[var(--ink-muted)]">Pengaman Harga</div>
                        <div className="font-bold text-[var(--ink-primary)]">
                          +{formatNumber(p.ongkir_efektif_rp)}
                        </div>
                        {p.ongkir_override_rp !== null && (
                          <div className="text-[10px] font-semibold text-amber-700">Khusus</div>
                        )}
                      </div>
                      <div>
                        <div className="text-[11px] text-[var(--ink-muted)]">HPP Efektif</div>
                        <div className="font-bold text-[var(--danger-600)]">
                          {formatNumber(p.hpp_efektif)}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Box Simulasi Qty di dalam Popup (Sinkron & Bertitik) */}
                <div className="tabular-nums rounded-2xl border border-emerald-700/20 bg-[var(--brand-50)] p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={popupSimQtyId}
                      className="text-xs font-bold text-[var(--brand-700)]"
                    >
                      Simulasi Qty ({p.satuan})
                    </label>
                    <input
                      id={popupSimQtyId}
                      type="text"
                      inputMode="numeric"
                      value={formatNumber(simQty)}
                      onFocus={(e) => {
                        if (simQty === 0) e.target.select();
                      }}
                      onChange={handleSimQtyChange}
                      placeholder="0"
                      className="tabular-nums w-32 rounded-xl border border-emerald-700/30 bg-white px-2.5 py-1.5 text-right text-sm font-bold text-[var(--ink-primary)]"
                    />
                  </div>

                  {parsedSimQty > 0 ? (
                    showDualChannels ? (
                      crmPick || slsPick ? (
                        <div className="space-y-2 border-t border-emerald-700/15 pt-2">
                          <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ink-secondary)]">
                            <span>Tier {(slsPick ?? crmPick)!.tier.label}</span>
                            <span>{formatNumber(parsedSimQty)} {p.satuan}</span>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div className="rounded-xl border border-blue-200 bg-white px-2.5 py-2">
                              <div className="text-[11px] font-semibold text-blue-700">Harga CRM</div>
                              {crmPick ? (() => {
                                const sim = calculateOrderSimulation({
                                  unitPrice: crmPick.unitPrice,
                                  qty: parsedSimQty,
                                  jasaScreenRp,
                                });
                                return (
                                  <>
                                    <div className="text-sm font-bold text-blue-700">
                                      {formatRupiah(sim.total)}
                                    </div>
                                    <div className="text-[11px] text-[var(--ink-muted)]">
                                      @{formatNumber(crmPick.unitPrice)} / {p.satuan}
                                    </div>
                                    {sim.jasaScreenFee > 0 && (
                                      <div className="text-[10px] font-semibold text-amber-800">
                                        +Screen {formatRupiah(sim.jasaScreenFee)}
                                      </div>
                                    )}
                                  </>
                                );
                              })() : (
                                <div className="text-xs text-[var(--ink-muted)]">—</div>
                              )}
                            </div>
                            <div className="rounded-xl border border-emerald-200 bg-white px-2.5 py-2">
                              <div className="text-[11px] font-semibold text-[var(--brand-700)]">
                                Harga Sales
                              </div>
                              {slsPick ? (() => {
                                const sim = calculateOrderSimulation({
                                  unitPrice: slsPick.unitPrice,
                                  qty: parsedSimQty,
                                  jasaScreenRp,
                                });
                                return (
                                  <>
                                    <div className="text-sm font-bold text-[var(--brand-700)]">
                                      {formatRupiah(sim.total)}
                                    </div>
                                    <div className="text-[11px] text-[var(--ink-muted)]">
                                      @{formatNumber(slsPick.unitPrice)} / {p.satuan}
                                    </div>
                                    {sim.jasaScreenFee > 0 && (
                                      <div className="text-[10px] font-semibold text-amber-800">
                                        +Screen {formatRupiah(sim.jasaScreenFee)}
                                      </div>
                                    )}
                                  </>
                                );
                              })() : (
                                <div className="text-xs text-[var(--ink-muted)]">—</div>
                              )}
                            </div>
                          </div>
                          {hasPolos && (
                            <div className="rounded-xl border border-sky-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-sky-800">
                              Barang Polos:{' '}
                              {polosCrm ? `CRM ${formatRupiah(polosCrm * parsedSimQty)} (@${formatNumber(polosCrm)})` : ''}
                              {polosCrm && polosSls ? ' • ' : ''}
                              {polosSls ? `SLS ${formatRupiah(polosSls * parsedSimQty)} (@${formatNumber(polosSls)})` : ''}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="border-t border-emerald-700/15 pt-2 text-xs text-[var(--ink-muted)]">
                          Harga belum tersedia (HPP belum diisi)
                        </div>
                      )
                    ) : singlePick ? (() => {
                      const sim = calculateOrderSimulation({
                        unitPrice: singlePick.unitPrice,
                        qty: parsedSimQty,
                        jasaScreenRp,
                      });
                      return (
                        <div className="space-y-1 border-t border-emerald-700/15 pt-2 text-xs">
                          <div className="flex items-center justify-between">
                            <div>
                              <div className="font-semibold text-[var(--ink-primary)]">
                                Tier {singlePick.tier.label}
                              </div>
                              <div className="text-[var(--ink-muted)]">
                                @{formatNumber(singlePick.unitPrice)} / {p.satuan}
                              </div>
                              {sim.jasaScreenFee > 0 && (
                                <div className="text-[11px] font-semibold text-amber-800">
                                  Subtotal {formatRupiah(sim.subtotal)} + Jasa Screen{' '}
                                  {formatRupiah(sim.jasaScreenFee)}
                                </div>
                              )}
                            </div>
                            <div className="text-right">
                              <div className="text-sm font-bold text-[var(--brand-700)]">
                                {formatRupiah(sim.total)}
                              </div>
                              <div className="text-[11px] text-[var(--ink-muted)]">
                                {formatNumber(parsedSimQty)} {p.satuan}
                              </div>
                            </div>
                          </div>
                          {polosSingle !== null && polosSingle > 0 && (
                            <div className="rounded-lg border border-sky-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-sky-800">
                              Barang Polos: {formatRupiah(polosSingle * parsedSimQty)} (@{formatNumber(polosSingle)} / {p.satuan})
                            </div>
                          )}
                        </div>
                      );
                    })() : (
                      <div className="border-t border-emerald-700/15 pt-2 text-xs text-[var(--ink-muted)]">
                        Harga belum tersedia
                      </div>
                    )
                  ) : (
                    <div className="border-t border-emerald-700/15 pt-2 text-xs text-[var(--brand-700)]">
                      Isi Qty atau tap salah satu tier di bawah
                    </div>
                  )}
                </div>

                {/* Harga Barang Polos & Grid 9 Tier Ringkas */}
                {(hasPolos || (canViewHpp && polosMargin !== null)) && (
                  <div className="tabular-nums flex items-center justify-between rounded-xl border border-sky-200 bg-sky-50/70 px-3 py-2 text-xs">
                    <div>
                      <div className="font-bold text-sky-900">Barang Polos</div>
                      {canViewHpp && polosMargin !== null && (
                        <div className="text-[10px] text-[var(--ink-muted)]">
                          Margin +{formatNumber(polosMargin)}
                        </div>
                      )}
                    </div>
                    <div className="text-right font-bold">
                      {showDualChannels ? (
                        <div className="leading-tight">
                          {polosCrm ? (
                            <div className="text-blue-700">CRM: {formatRupiah(polosCrm)}</div>
                          ) : null}
                          {polosSls ? (
                            <div className="text-[var(--brand-700)]">SLS: {formatRupiah(polosSls)}</div>
                          ) : null}
                          {!polosCrm && !polosSls && (
                            <span className="text-[var(--ink-muted)]">HPP belum diisi</span>
                          )}
                        </div>
                      ) : (
                        <span className="text-[var(--ink-primary)]">
                          {polosSingle !== null && polosSingle > 0 ? formatRupiah(polosSingle) : '—'}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <div className="tabular-nums">
                  <div className="mb-1.5 flex items-center justify-between text-xs text-[var(--ink-muted)]">
                    <span className="font-semibold">Daftar Harga {p.tiers.length} Tier</span>
                    <span>Tap tier untuk simulasi cepat</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {p.tiers.map((tier) => {
                      const isActive = activeMinQty !== null && activeMinQty === tier.min_qty;
                      const unsetMargin = tier.margin_rp === null;
                      const hppZero = (p.hpp_beli ?? 0) + marketAdj <= 0;

                      return (
                        <button
                          key={tier.tier_id}
                          type="button"
                          onClick={() => setSimQty(tier.min_qty)}
                          className={`rounded-xl border p-2 text-left transition ${
                            isActive
                              ? 'border-[var(--brand-700)] bg-[var(--brand-50)] ring-1 ring-[var(--brand-700)]'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-page)] hover:bg-[var(--bg-subtle)]'
                          }`}
                        >
                          <div
                            className={`text-[11px] font-semibold ${
                              isActive ? 'text-[var(--brand-700)]' : 'text-[var(--ink-muted)]'
                            }`}
                          >
                            {tier.label}
                          </div>
                          {canViewHpp || showDualChannels ? (
                            unsetMargin ? (
                              <div className="text-[11px] text-[var(--ink-muted)]">Belum diatur</div>
                            ) : hppZero ? (
                              <div className="text-xs font-semibold text-[var(--ink-muted)]">
                                +{formatNumber(tier.margin_rp)}
                              </div>
                            ) : (
                              <div className="mt-0.5 space-y-0.5 leading-tight">
                                {canViewCrm && (
                                  <div className="text-xs font-bold text-blue-700">
                                    C: {formatNumber(tier.harga_crm)}
                                  </div>
                                )}
                                {canViewSales && (
                                  <div className="text-xs font-bold text-[var(--brand-700)]">
                                    S: {formatNumber(tier.harga_sales)}
                                  </div>
                                )}
                                {canViewHpp && (
                                  <div className="text-[10px] text-[var(--ink-muted)]">
                                    Mrg +{formatNumber(tier.margin_rp)}
                                  </div>
                                )}
                              </div>
                            )
                          ) : (
                            <div className="mt-0.5 text-xs font-bold text-[var(--ink-primary)]">
                              {(() => {
                                const price = canViewCrm
                                  ? tier.harga_crm
                                  : canViewSales
                                    ? tier.harga_sales
                                    : null;
                                return price !== null ? formatRupiah(price) : '—';
                              })()}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Tombol Aksi di Footer Popup */}
                {popupCopyPromptChannel ? (
                  <div className="space-y-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-page)] p-3">
                    <p className="text-xs font-bold text-[var(--ink-primary)]">
                      Pilih jenis harga yang mau disalin ({popupCopyPromptChannel}):
                    </p>
                    <div className="flex flex-col gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopyQuote(p, popupCopyPromptChannel, 'CETAK')}
                        className="inline-flex min-h-10 items-center justify-between rounded-xl bg-[var(--brand-700)] px-3.5 py-2 text-xs font-bold text-white hover:bg-[var(--brand-600)]"
                      >
                        <span>Salin Harga Cetak / Sablon</span>
                        {isUnderScreenThreshold && (
                          <span className="text-[10px] font-normal opacity-90">
                            +Screen {formatRupiah(jasaScreenRp)}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyQuote(p, popupCopyPromptChannel, 'POLOS')}
                        className="inline-flex min-h-10 items-center justify-between rounded-xl border border-sky-300 bg-sky-50 px-3.5 py-2 text-xs font-bold text-sky-900 hover:bg-sky-100"
                      >
                        <span>Salin Harga Barang Polos</span>
                        <span className="text-[10px] font-normal text-sky-700">
                          Tanpa Jasa Screen
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPopupCopyPromptChannel(null)}
                        className="min-h-8 rounded-xl border border-[var(--border-subtle)] bg-white px-3 py-1 text-xs font-semibold text-[var(--ink-muted)]"
                      >
                        Batal
                      </button>
                    </div>
                  </div>
                ) : (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {showDualChannels ? (
                    <>
                      <button
                        type="button"
                        onClick={() => handleCopyQuote(p, 'SALES')}
                        className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-700)] px-3 py-2 text-xs font-bold text-white hover:bg-[var(--brand-600)]"
                      >
                        {copiedId === `${p.id}-SALES` ? (
                          <>
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            SLS Tersalin
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            Salin SLS
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopyQuote(p, 'CRM')}
                        className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700 hover:bg-blue-100"
                      >
                        {copiedId === `${p.id}-CRM` ? (
                          <>
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            CRM Tersalin
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            Salin CRM
                          </>
                        )}
                      </button>
                      {canEditHpp && onRequestHppEdit && (
                        <button
                          type="button"
                          onClick={() => {
                            setPopupProductId(null);
                            onRequestHppEdit(p);
                          }}
                          className="inline-flex min-h-10 items-center justify-center gap-1 rounded-xl border border-[var(--border-strong)] bg-white px-3 py-2 text-xs font-bold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          Edit
                        </button>
                      )}
                    </>
                  ) : canViewCrm || canViewSales ? (
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyQuote(p, canViewCrm && !canViewSales ? 'CRM' : 'SALES')
                      }
                      className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-700)] px-3 py-2 text-xs font-bold text-white hover:bg-[var(--brand-600)]"
                    >
                      {copiedId === `${p.id}-${canViewCrm && !canViewSales ? 'CRM' : 'SALES'}` ? (
                        <>
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          Tersalin
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          Salin WA
                        </>
                      )}
                    </button>
                  ) : null}
                </div>
                )}
              </div>
            );
          })()}
        </dialog>
      )}

      {/* Dialog Pilihan Format Salin WhatsApp (Cetak vs Barang Polos) */}
      <dialog
        ref={copyDialogRef}
        aria-labelledby={copyChoiceTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onClick={(e) => {
          if (e.target === copyDialogRef.current) setCopyChoiceTarget(null);
        }}
      >
        {copyChoiceTarget && (() => {
          const { product, channel } = copyChoiceTarget;
          const polosVal =
            channel === 'CRM' ? product.polos_harga_crm ?? 0 : product.polos_harga_sales ?? 0;
          const tierPick =
            parsedSimQty > 0 ? pickTierForQty(product.tiers, parsedSimQty, channel) : null;
          const cetakSim = tierPick
            ? calculateOrderSimulation({
                unitPrice: tierPick.unitPrice,
                qty: parsedSimQty,
                jasaScreenRp,
              })
            : null;

          return (
            <div className="space-y-4 p-5">
              <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
                <div>
                  <h3 id={copyChoiceTitleId} className="text-base font-bold text-[var(--ink-primary)]">
                    Pilih Format Salin WhatsApp
                  </h3>
                  <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
                    {product.nama_produk} ({channel})
                    {parsedSimQty > 0 ? ` • Simulasi ${formatNumber(parsedSimQty)} ${product.satuan}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCopyChoiceTarget(null)}
                  aria-label="Tutup pilihan salin WA"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-track)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => void handleCopyQuote(product, channel, 'CETAK')}
                  className="flex w-full items-center justify-between gap-3 rounded-2xl border border-emerald-300 bg-[var(--brand-50)] px-4 py-3 text-left transition hover:bg-emerald-100"
                >
                  <div>
                    <p className="text-sm font-bold text-[var(--brand-700)]">
                      Salin Harga Cetak / Sablon
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">
                      {cetakSim
                        ? cetakSim.jasaScreenFee > 0
                          ? `Total ${formatRupiah(cetakSim.total)} (termasuk Jasa Screen ${formatRupiah(cetakSim.jasaScreenFee)})`
                          : `Total ${formatRupiah(cetakSim.total)} (@${formatNumber(cetakSim.unitPrice)} / ${product.satuan})`
                        : jasaScreenRp > 0
                          ? `Daftar tier cetak + info Jasa Screen ${formatRupiah(jasaScreenRp)} (< 1.000 Pcs)`
                          : 'Daftar lengkap tier harga cetak/sablon'}
                    </p>
                  </div>
                  <Copy className="h-4 w-4 shrink-0 text-[var(--brand-700)]" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => void handleCopyQuote(product, channel, 'POLOS')}
                  className="flex w-full items-center justify-between gap-3 rounded-2xl border border-sky-300 bg-sky-50 px-4 py-3 text-left transition hover:bg-sky-100"
                >
                  <div>
                    <p className="text-sm font-bold text-sky-900">
                      Salin Harga Barang Polos
                    </p>
                    <p className="mt-0.5 text-xs text-sky-800">
                      {parsedSimQty > 0 && polosVal > 0
                        ? `Total ${formatRupiah(polosVal * parsedSimQty)} (@${formatNumber(polosVal)} / ${product.satuan}, tanpa Jasa Screen)`
                        : `Harga satuan ${formatRupiah(polosVal)} / ${product.satuan} (tanpa Jasa Screen)`}
                    </p>
                  </div>
                  <Copy className="h-4 w-4 shrink-0 text-sky-800" aria-hidden="true" />
                </button>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setCopyChoiceTarget(null)}
                  className="min-h-9 rounded-xl border border-[var(--border-strong)] bg-white px-4 py-1.5 text-xs font-semibold text-[var(--ink-primary)]"
                >
                  Batal
                </button>
              </div>
            </div>
          );
        })()}
      </dialog>
    </section>
  );
}
