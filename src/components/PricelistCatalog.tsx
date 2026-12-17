import { useId, useMemo, useState } from 'react';
import { Calculator, Check, Copy, Pencil, Search } from 'lucide-react';
import type { PricelistPayload, PricelistProduct } from '../types/pricing';
import { fallbackPermissionsForRole } from '../services/pricelistService';
import {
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

export function PricelistCatalog({
  payload,
  onNotify,
  onRequestHppEdit,
}: PricelistCatalogProps) {
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [onlyMissingHpp, setOnlyMissingHpp] = useState(false);
  const [simQty, setSimQty] = useState<string>('0');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const searchInputId = useId();
  const simQtyId = useId();
  const tableCaptionId = useId();

  const perms = payload.permissions ?? fallbackPermissionsForRole(payload.role);
  const canViewHpp = perms.can_view_hpp;
  const canEditHpp = perms.can_edit_hpp;
  const canViewCrm = perms.can_view_crm_price;
  const canViewSales = perms.can_view_sales_price;
  const parsedSimQty = Math.max(0, Number(simQty) || 0);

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

  async function handleCopyQuote(product: PricelistProduct, channel: 'CRM' | 'SALES') {
    const text = formatWhatsAppQuote(product, channel, parsedSimQty);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(`${product.id}-${channel}`);
      onNotify(
        parsedSimQty > 0
          ? `Penawaran ${product.nama_produk} (${formatNumber(parsedSimQty)} ${product.satuan} • ${channel}) disalin.`
          : `Daftar harga ${product.nama_produk} (${channel}) disalin.`
      );
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      onNotify('Gagal menyalin ke clipboard — izinkan akses clipboard di browser.');
    }
  }

  return (
    <section aria-labelledby="catalog-heading" className="space-y-4">
      <div className="apple-card flex flex-col gap-4 p-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2
            id="catalog-heading"
            className="text-xl font-bold tracking-[-0.02em] text-[var(--ink-primary)]"
          >
            {canViewHpp && perms.can_manage_team
              ? 'Daftar Harga 9 Tier'
              : canViewHpp
                ? `${perms.label} — Pricelist & HPP`
                : canViewCrm && !canViewSales
                  ? 'Pricelist Resmi CRM'
                  : 'Pricelist Resmi Sales'}
          </h2>
          <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
            {filteredProducts.length} dari {payload.products.length} produk • 9 tier kuantitas
          </p>
        </div>

        <div role="search" className="flex w-full flex-col gap-3 sm:flex-row sm:items-end lg:w-auto">
          <div className="w-full min-w-0 sm:min-w-60 sm:flex-1">
            <label
              htmlFor={searchInputId}
              className="mb-1 block text-[11px] font-semibold text-[var(--ink-muted)]"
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

          <div className="w-full sm:w-40">
            <label
              htmlFor={simQtyId}
              className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-[var(--ink-muted)]"
            >
              <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
              Simulasi Qty
            </label>
            <input
              id={simQtyId}
              type="text"
              inputMode="numeric"
              value={simQty}
              onFocus={(e) => {
                if (e.target.value === '0') e.target.select();
              }}
              onChange={(e) => {
                const digits = e.target.value.replace(/[^0-9]/g, '');
                setSimQty(digits === '' ? '0' : digits.replace(/^0+(?=\d)/, ''));
              }}
              placeholder="0"
              className="tabular-nums min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] px-3 py-2 text-right text-sm font-semibold text-[var(--ink-primary)] focus:bg-white"
            />
          </div>
        </div>
      </div>

      {/* Filter Kategori */}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter kategori produk">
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

      {/* Tabel Semantik Pricelist */}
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
                    <th scope="col">Ongkir</th>
                    <th scope="col">HPP Efektif</th>
                  </>
                )}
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
                const estRole = canViewCrm && !canViewSales ? 'CRM' : 'SALES';
                const simPick =
                  parsedSimQty > 0 ? pickTierForQty(product.tiers, parsedSimQty, estRole) : null;
                const simTotal = simPick && parsedSimQty > 0 ? simPick.unitPrice * parsedSimQty : null;
                const marketAdj = product.penyesuaian_pasar_rp ?? 0;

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
                          {marketAdj !== 0 && (
                            <div className="text-[10px] font-bold text-amber-700">
                              {marketAdj > 0 ? `+${formatNumber(marketAdj)}` : formatNumber(marketAdj)} pasar
                            </div>
                          )}
                        </td>
                        <td data-label="Ongkir" className="text-[var(--ink-secondary)]">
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

                    {product.tiers.map((tier) => {
                      if (canViewHpp || (canViewCrm && canViewSales)) {
                        const unsetMargin = tier.margin_rp === null;
                        return (
                          <td key={tier.tier_id} data-label={tier.label}>
                            {unsetMargin ? (
                              <span className="text-xs text-[var(--ink-muted)]" title="Margin tier belum diatur">
                                Belum diatur
                              </span>
                            ) : (product.hpp_beli ?? 0) + marketAdj <= 0 ? (
                              <span className="text-xs text-[var(--ink-muted)]">+{formatNumber(tier.margin_rp)}</span>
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
                      {simPick && simTotal !== null ? (
                        <div className="flex flex-col items-end leading-tight">
                          <span className="font-bold text-[var(--brand-700)]">
                            {formatRupiah(simTotal)}
                          </span>
                          <span className="text-[11px] text-[var(--ink-muted)]">
                            @{formatNumber(simPick.unitPrice)} ({simPick.tier.label})
                          </span>
                        </div>
                      ) : (
                        <span className="text-xs text-[var(--ink-muted)]">—</span>
                      )}
                    </td>

                    <td data-label="Aksi">
                      <div className="flex items-center justify-end gap-1.5">
                        {canViewCrm && canViewSales ? (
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
    </section>
  );
}
