import { useEffect, useId, useState } from 'react';
import { Save } from 'lucide-react';
import type { CategoryTierMarginRow, ChannelMarkups, PricelistPayload } from '../types/pricing';
import { fetchAdminMargins, saveAdminMarginConfig } from '../services/pricelistService';
import { ConfirmDialog } from './ConfirmDialog';

interface AdminMarginSettingsProps {
  payload: PricelistPayload;
  onSaved: (message: string) => Promise<void>;
}

function formatThousandsInput(raw: string): string {
  if (raw === '' || raw === '-') return raw;
  const isNeg = raw.startsWith('-');
  const clean = (isNeg ? raw.slice(1) : raw).replace(/[^0-9]/g, '');
  if (clean === '') return isNeg ? '-' : '';
  return `${isNeg ? '-' : ''}${Number(clean).toLocaleString('id-ID')}`;
}

function parseFormattedNumberInput(
  e: React.ChangeEvent<HTMLInputElement>,
  allowNegative = false
): string {
  const el = e.currentTarget;
  const rawValue = el.value;
  const selectionEnd = el.selectionStart ?? rawValue.length;
  const digitsBeforeCursor = rawValue.slice(0, selectionEnd).replace(/[^0-9]/g, '').length;
  const hasNeg = allowNegative && rawValue.trim().startsWith('-');
  const digits = rawValue.replace(/[^0-9]/g, '').slice(0, 10);
  const nextRaw = digits === '' ? (hasNeg ? '-' : '') : `${hasNeg ? '-' : ''}${String(Number(digits))}`;
  const nextFormatted = formatThousandsInput(nextRaw);

  if (typeof requestAnimationFrame === 'function') {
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
        // Ignore inputs that disallow selection updates
      }
    });
  }
  return nextRaw;
}

export function AdminMarginSettings({ payload, onSaved }: AdminMarginSettingsProps) {
  const [ongkirMap, setOngkirMap] = useState<Record<string, string>>({});
  const [polosMap, setPolosMap] = useState<Record<string, string>>({});
  const [marginMap, setMarginMap] = useState<Record<string, string>>({});
  const [crmPct, setCrmPct] = useState<string>(String(payload.markups?.CRM ?? 1));
  const [salesPct, setSalesPct] = useState<string>(String(payload.markups?.SALES ?? 2));
  const [jasaScreenRp, setJasaScreenRp] = useState<string>(
    String(payload.jasa_screen_rp ?? 60000)
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const crmInputId = useId();
  const salesInputId = useId();
  const screenInputId = useId();
  const tableCaptionId = useId();

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchAdminMargins()
      .then((rows) => {
        if (!active) return;
        const nextOngkir: Record<string, string> = {};
        const nextPolos: Record<string, string> = {};
        for (const c of payload.categories) {
          nextOngkir[c.id] = String(Math.round(Number(c.default_ongkir_rp ?? 0)));
          nextPolos[c.id] =
            c.polos_margin_rp === null || c.polos_margin_rp === undefined
              ? ''
              : String(Math.round(Number(c.polos_margin_rp)));
        }
        setOngkirMap(nextOngkir);
        setPolosMap(nextPolos);

        const nextMargins: Record<string, string> = {};
        for (const r of rows) {
          nextMargins[`${r.category_id}:${r.tier_id}`] =
            r.margin_rp === null || r.margin_rp === undefined
              ? ''
              : String(Math.round(Number(r.margin_rp)));
        }
        setMarginMap(nextMargins);
        setCrmPct(String(payload.markups?.CRM ?? 1));
        setSalesPct(String(payload.markups?.SALES ?? 2));
        setJasaScreenRp(String(Math.round(Number(payload.jasa_screen_rp ?? 60000))));
      })
      .catch((err) => {
        if (active) setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat setting margin.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [payload]);

  async function executeSave() {
    setSaving(true);
    setErrorMsg(null);
    try {
      const categoriesPayload = payload.categories.map((c) => {
        const rawPolos = (polosMap[c.id] ?? '').trim();
        const polosNum = rawPolos === '' || rawPolos === '-' ? null : Number(rawPolos);
        return {
          id: c.id,
          default_ongkir_rp: Math.max(0, Number(ongkirMap[c.id]) || 0),
          polos_margin_rp: polosNum !== null && Number.isFinite(polosNum) ? polosNum : null,
        };
      });

      const marginsPayload: CategoryTierMarginRow[] = [];
      for (const c of payload.categories) {
        for (const t of payload.tiers) {
          const raw = (marginMap[`${c.id}:${t.id}`] ?? '').trim();
          const num = raw === '' || raw === '-' ? null : Number(raw);
          marginsPayload.push({
            category_id: c.id,
            tier_id: t.id,
            margin_rp: num !== null && Number.isFinite(num) ? num : null,
          });
        }
      }

      const markupsPayload: ChannelMarkups = {
        CRM: Math.max(0, Number(crmPct) || 0),
        SALES: Math.max(0, Number(salesPct) || 0),
      };

      await saveAdminMarginConfig({
        categories: categoriesPayload,
        margins: marginsPayload,
        markups: markupsPayload,
        jasa_screen_rp: Math.max(0, Number(jasaScreenRp) || 0),
      });

      setConfirmOpen(false);
      await onSaved('Setting Margin, Pengaman Harga, Barang Polos, Jasa Screen & Persentase CRM/Sales diperbarui.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan margin.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="margin-heading" className="space-y-4">
      {/* Toolbar Penuh: Judul + Persentase SALES & CRM + Simpan Setting dalam 1 Bar Rapi */}
      <div className="apple-card flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <h2 id="margin-heading" className="text-xl font-bold tracking-[-0.02em] text-[var(--ink-primary)]">
            Setting Margin, Pengaman Harga &amp; Persentase
          </h2>
          <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
            Kosongkan kotak margin jika tier qty tersebut belum boleh dijual di akun Sales/CRM.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="w-44">
            <label htmlFor={screenInputId} className="mb-1 block text-[11px] font-bold text-amber-800">
              Jasa Screen &lt; 1.000 Pcs (Rp)
            </label>
            <div className="relative">
              <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-xs font-bold text-[var(--ink-muted)]">
                Rp
              </span>
              <input
                id={screenInputId}
                type="text"
                inputMode="numeric"
                value={formatThousandsInput(jasaScreenRp)}
                onChange={(e) => setJasaScreenRp(parseFormattedNumberInput(e, false))}
                className="tabular-nums min-h-10 w-full rounded-xl border border-amber-300 bg-[var(--warn-50)] py-1.5 pr-3 pl-8 text-right text-sm font-bold text-amber-950 focus:bg-white"
              />
            </div>
          </div>

          <div className="w-36">
            <label htmlFor={salesInputId} className="mb-1 block text-[11px] font-bold text-[var(--brand-700)]">
              Kenaikan Harga SALES (%)
            </label>
            <div className="relative">
              <input
                id={salesInputId}
                type="text"
                inputMode="decimal"
                value={salesPct}
                onChange={(e) => setSalesPct(e.target.value.replace(/[^0-9.]/g, ''))}
                className="tabular-nums min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] py-1.5 pr-7 pl-3 text-right text-sm font-bold focus:bg-white"
              />
              <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs font-bold text-[var(--ink-muted)]">
                %
              </span>
            </div>
          </div>

          <div className="w-36">
            <label htmlFor={crmInputId} className="mb-1 block text-[11px] font-bold text-blue-700">
              Kenaikan Harga CRM (%)
            </label>
            <div className="relative">
              <input
                id={crmInputId}
                type="text"
                inputMode="decimal"
                value={crmPct}
                onChange={(e) => setCrmPct(e.target.value.replace(/[^0-9.]/g, ''))}
                className="tabular-nums min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] py-1.5 pr-7 pl-3 text-right text-sm font-bold focus:bg-white"
              />
              <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs font-bold text-[var(--ink-muted)]">
                %
              </span>
            </div>
          </div>

          <button
            type="button"
            disabled={loading || saving}
            onClick={() => setConfirmOpen(true)}
            className="inline-flex min-h-10 items-center gap-2 rounded-full bg-[var(--brand-700)] px-5 py-2 text-xs font-bold text-white transition hover:bg-[var(--brand-600)] disabled:opacity-50"
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            Simpan Setting
          </button>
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

      {/* Matriks 8 Kategori x 9 Tier */}
      <div
        tabIndex={0}
        role="region"
        aria-labelledby={tableCaptionId}
        className="table-wrapper shadow-xs"
      >
        <table className="pricelist-table tabular-nums">
          <caption id={tableCaptionId} className="visually-hidden">
            Matriks pengaman harga default dan margin Rupiah per kategori dan tier qty
          </caption>
          <thead>
            <tr>
              <th scope="col">Kategori Produk</th>
              <th scope="col">Pengaman Harga (Rp)</th>
              <th scope="col">Barang Polos (Rp)</th>
              {payload.tiers.map((t) => (
                <th key={t.id} scope="col">
                  {t.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {payload.categories.map((cat) => (
              <tr key={cat.id}>
                <th scope="row" className="text-sm font-bold text-[var(--ink-primary)]">
                  {cat.name}
                </th>
                <td>
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label={`Pengaman Harga default ${cat.name}`}
                    value={formatThousandsInput(ongkirMap[cat.id] ?? '')}
                    onChange={(e) => {
                      const next = parseFormattedNumberInput(e, false);
                      setOngkirMap((prev) => ({ ...prev, [cat.id]: next }));
                    }}
                    className="tabular-nums min-h-10 w-24 rounded-lg border border-amber-300 bg-[var(--warn-50)] px-2.5 py-1 text-right text-sm font-bold text-amber-950"
                  />
                </td>
                <td>
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label={`Barang Polos ${cat.name}`}
                    value={formatThousandsInput(polosMap[cat.id] ?? '')}
                    placeholder="—"
                    onChange={(e) => {
                      const next = parseFormattedNumberInput(e, true);
                      setPolosMap((prev) => ({ ...prev, [cat.id]: next }));
                    }}
                    className="tabular-nums min-h-10 w-24 rounded-lg border border-sky-300 bg-sky-50/70 px-2.5 py-1 text-right text-sm font-bold text-sky-900 placeholder:text-[var(--ink-muted)]"
                  />
                </td>
                {payload.tiers.map((tier) => {
                  const key = `${cat.id}:${tier.id}`;
                  return (
                    <td key={tier.id}>
                      <input
                        type="text"
                        inputMode="numeric"
                        aria-label={`Margin ${cat.name} ${tier.label}`}
                        value={formatThousandsInput(marginMap[key] ?? '')}
                        placeholder="—"
                        onChange={(e) => {
                          const next = parseFormattedNumberInput(e, true);
                          setMarginMap((prev) => ({ ...prev, [key]: next }));
                        }}
                        className="tabular-nums min-h-10 w-24 rounded-lg border border-[var(--border-strong)] bg-white px-2.5 py-1 text-right text-sm font-semibold text-[var(--brand-700)] placeholder:text-[var(--ink-muted)]"
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Simpan Perubahan Margin & Persentase?"
        description="Perubahan margin Rupiah, pengaman harga kategori, Jasa Screen (< 1.000 Pcs), dan persentase CRM/Sales akan langsung memperbarui seluruh harga pricelist."
        confirmLabel="Ya, Simpan & Terapkan"
        busy={saving}
        onConfirm={() => void executeSave()}
        onCancel={() => {
          if (!saving) setConfirmOpen(false);
        }}
      />
    </section>
  );
}
