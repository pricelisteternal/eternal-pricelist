import { useEffect, useId, useState } from 'react';
import { Save } from 'lucide-react';
import type { CategoryTierMarginRow, ChannelMarkups, PricelistPayload } from '../types/pricing';
import { fetchAdminMargins, saveAdminMarginConfig } from '../services/pricelistService';
import { ConfirmDialog } from './ConfirmDialog';

interface AdminMarginSettingsProps {
  payload: PricelistPayload;
  onSaved: (message: string) => Promise<void>;
}

export function AdminMarginSettings({ payload, onSaved }: AdminMarginSettingsProps) {
  const [ongkirMap, setOngkirMap] = useState<Record<string, string>>({});
  const [marginMap, setMarginMap] = useState<Record<string, string>>({});
  const [crmPct, setCrmPct] = useState<string>(String(payload.markups?.CRM ?? 1));
  const [salesPct, setSalesPct] = useState<string>(String(payload.markups?.SALES ?? 2));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const crmInputId = useId();
  const salesInputId = useId();
  const tableCaptionId = useId();

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchAdminMargins()
      .then((rows) => {
        if (!active) return;
        const nextOngkir: Record<string, string> = {};
        for (const c of payload.categories) {
          nextOngkir[c.id] = String(c.default_ongkir_rp ?? 0);
        }
        setOngkirMap(nextOngkir);

        const nextMargins: Record<string, string> = {};
        for (const r of rows) {
          nextMargins[`${r.category_id}:${r.tier_id}`] =
            r.margin_rp === null || r.margin_rp === undefined ? '' : String(r.margin_rp);
        }
        setMarginMap(nextMargins);
        setCrmPct(String(payload.markups?.CRM ?? 1));
        setSalesPct(String(payload.markups?.SALES ?? 2));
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
      const categoriesPayload = payload.categories.map((c) => ({
        id: c.id,
        default_ongkir_rp: Math.max(0, Number(ongkirMap[c.id]) || 0),
      }));

      const marginsPayload: CategoryTierMarginRow[] = [];
      for (const c of payload.categories) {
        for (const t of payload.tiers) {
          const raw = (marginMap[`${c.id}:${t.id}`] ?? '').trim();
          marginsPayload.push({
            category_id: c.id,
            tier_id: t.id,
            margin_rp: raw === '' ? null : Number(raw),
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
      });

      setConfirmOpen(false);
      await onSaved('Setting Margin, Ongkir Kategori, dan Persentase CRM/Sales diperbarui.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan margin.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="margin-heading" className="space-y-5">
      <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="margin-heading" className="text-lg font-bold text-[var(--ink-primary)]">
            Setting Margin (Rp), Ongkir &amp; Persentase Channel
          </h2>
          <p className="text-xs text-[var(--ink-secondary)]">
            Kosongkan kotak margin jika tier qty tersebut belum boleh dijual (tidak akan muncul
            di akun Sales/CRM).
          </p>
        </div>

        <button
          type="button"
          disabled={loading || saving}
          onClick={() => setConfirmOpen(true)}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[var(--brand-700)] px-4 py-2 text-xs font-bold text-white hover:bg-[var(--brand-600)] disabled:opacity-50"
        >
          <Save className="h-4 w-4" aria-hidden="true" />
          Simpan Semua Setting
        </button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-[var(--danger-50)] p-3 text-sm font-medium text-[var(--danger-600)]"
        >
          {errorMsg}
        </div>
      )}

      {/* Pengkali Persentase CRM vs Sales */}
      <div className="grid gap-4 rounded-xl border border-[var(--border-subtle)] bg-white p-5 sm:grid-cols-2 lg:max-w-xl">
        <div>
          <label htmlFor={salesInputId} className="mb-1 block text-xs font-bold text-[var(--brand-700)]">
            Kenaikan Harga SALES (%)
          </label>
          <div className="relative">
            <input
              id={salesInputId}
              type="text"
              inputMode="decimal"
              value={salesPct}
              onChange={(e) => setSalesPct(e.target.value.replace(/[^0-9.]/g, ''))}
              className="tabular-nums min-h-11 w-full rounded-lg border border-[var(--border-strong)] py-2 pr-8 pl-3 text-right text-sm font-bold"
            />
            <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs font-bold text-[var(--ink-muted)]">
              %
            </span>
          </div>
        </div>

        <div>
          <label htmlFor={crmInputId} className="mb-1 block text-xs font-bold text-blue-700">
            Kenaikan Harga CRM (%)
          </label>
          <div className="relative">
            <input
              id={crmInputId}
              type="text"
              inputMode="decimal"
              value={crmPct}
              onChange={(e) => setCrmPct(e.target.value.replace(/[^0-9.]/g, ''))}
              className="tabular-nums min-h-11 w-full rounded-lg border border-[var(--border-strong)] py-2 pr-8 pl-3 text-right text-sm font-bold"
            />
            <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs font-bold text-[var(--ink-muted)]">
              %
            </span>
          </div>
        </div>
      </div>

      {/* Matriks 8 Kategori x 9 Tier */}
      <div
        tabIndex={0}
        role="region"
        aria-labelledby={tableCaptionId}
        className="table-wrapper shadow-xs"
      >
        <table className="pricelist-table tabular-nums">
          <caption id={tableCaptionId} className="visually-hidden">
            Matriks ongkir default dan margin Rupiah per kategori dan tier qty
          </caption>
          <thead>
            <tr>
              <th scope="col">Kategori Produk</th>
              <th scope="col">Ongkir Default (Rp)</th>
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
                    inputMode="decimal"
                    aria-label={`Ongkir default ${cat.name}`}
                    value={ongkirMap[cat.id] ?? ''}
                    onChange={(e) =>
                      setOngkirMap((prev) => ({
                        ...prev,
                        [cat.id]: e.target.value.replace(/[^0-9.]/g, ''),
                      }))
                    }
                    className="tabular-nums min-h-10 w-24 rounded-lg border border-amber-300 bg-[var(--warn-50)] px-2.5 py-1 text-right text-sm font-bold text-amber-950"
                  />
                </td>
                {payload.tiers.map((tier) => {
                  const key = `${cat.id}:${tier.id}`;
                  return (
                    <td key={tier.id}>
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={`Margin ${cat.name} ${tier.label}`}
                        value={marginMap[key] ?? ''}
                        placeholder="—"
                        onChange={(e) =>
                          setMarginMap((prev) => ({
                            ...prev,
                            [key]: e.target.value.replace(/[^0-9.-]/g, ''),
                          }))
                        }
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
        description="Perubahan margin Rupiah, ongkir kategori, dan persentase CRM/Sales akan langsung memperbarui seluruh harga pricelist."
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
