import { describe, expect, it } from 'vitest';
import type { ProductStockProfile, PurchasingSettings } from '../types/pricing';
import { analyzeStockProfile, computeFormulaRecommendation } from './purchasing';

function makeStockItem(overrides: Partial<ProductStockProfile> = {}): ProductStockProfile {
  return {
    product_id: 'p-1',
    kode_barang: '100032',
    nama_produk: '12 oz Datar 7 gr Starindo',
    category_id: 'c-1',
    category_name: 'Cup Datar',
    satuan: 'Pcs',
    jogja_stock: 10000,
    semarang_stock: 10000,
    transit_stock: 0,
    total_stock: 20000,
    available_to_sell: 20000,
    jogja_min_stock: 5000,
    semarang_min_stock: 5000,
    move_type: 'SUPER_FAST',
    locked_manual: false,
    period_months: 6,
    period_start_date: '2026-07-01',
    period_end_date: '2026-12-31',
    qty_in_period: 120000,
    qty_out_raw_period: 90000,
    transfer_out_period: 0,
    net_out_period: 90000,
    avg_monthly_out: 15000,
    last_month_out: 15000,
    last_month_jogja_out: 9000,
    last_month_semarang_out: 6000,
    last_month_label: 'Des 2026',
    max_avg_or_last_out: 15000,
    jogja_out_monthly: 9000,
    semarang_out_monthly: 6000,
    active_months_count: 6,
    days_since_last_out: 2,
    recommended_move_type: 'FAST',
    recommended_jogja_min: 4500,
    recommended_semarang_min: 3000,
    stock_synced_at: null,
    analytics_synced_at: '2026-12-31T10:00:00Z',
    best_supplier_name: 'PT Mitra Jaya',
    best_supplier_price: 365,
    best_supplier_date: '2026-12-23',
    best_supplier_invoice: 'PI.2026.12.001',
    supplier_count: 2,
    ...overrides,
  };
}

const DEFAULT_SETTINGS: PurchasingSettings = {
  analysis_months: 6,
  super_fast_monthly_min: 70000,
  fast_monthly_min: 30000,
  medium_monthly_min: 20000,
  slow_rutin_min_months: 4,
  dead_stock_days: 90,
  target_buffer_days: 15,
  min_stock_basis: 'MAX_AVG_LAST',
  apply_mode: 'OPTIONAL',
  last_stock_sync_at: null,
  last_analytics_sync_at: null,
};

describe('analyzeStockProfile & computeFormulaRecommendation', () => {
  it('flags BUY when either warehouse is below min and other warehouse has no surplus >= 500', () => {
    const res = analyzeStockProfile(
      makeStockItem({
        jogja_stock: 1800,
        semarang_stock: 2000,
        total_stock: 3800,
        jogja_min_stock: 5000,
        semarang_min_stock: 5000,
        avg_monthly_out: 75000,
      })
    );
    expect(res.action).toBe('BUY');
    expect(res.suggestedBuyQty).toBeGreaterThanOrEqual(500);
  });

  it('flags TRANSFER Semarang -> Jogja when Jogja is low and Semarang has surplus >= 500', () => {
    const res = analyzeStockProfile(
      makeStockItem({
        jogja_stock: 1500,
        semarang_stock: 18500,
        total_stock: 20000,
        jogja_min_stock: 5000,
        semarang_min_stock: 4000,
      })
    );
    expect(res.action).toBe('TRANSFER');
    expect(res.transferFrom).toBe('Gudang Semarang');
    expect(res.transferTo).toBe('Gudang Yogyakarta');
    expect(res.transferQty).toBeGreaterThan(0);
    expect(res.transferNote).toContain('Semarang → Jogja');
  });

  it('flags UNMONITORED for DEAD_STOCK and SAFE when both branches exceed thresholds', () => {
    const dead = analyzeStockProfile(makeStockItem({ move_type: 'DEAD_STOCK' }));
    expect(dead.action).toBe('UNMONITORED');
    expect(dead.label).toContain('Dead Stock');

    const safe = analyzeStockProfile(
      makeStockItem({
        jogja_stock: 12000,
        semarang_stock: 9000,
        total_stock: 21000,
      })
    );
    expect(safe.action).toBe('SAFE');
  });

  it('classifies all 7 movement tiers using MAX(Rata2, LastMonth) and frequency bands', () => {
    // Promoted to SUPER_FAST via last_month_out >= 70.000 even when avg is lower
    expect(
      computeFormulaRecommendation(
        makeStockItem({ avg_monthly_out: 25000, last_month_out: 72000, active_months_count: 3 }),
        DEFAULT_SETTINGS
      ).moveType
    ).toBe('SUPER_FAST');

    // FAST >= 30.000
    expect(
      computeFormulaRecommendation(
        makeStockItem({ avg_monthly_out: 31000, last_month_out: 20000, active_months_count: 5 }),
        DEFAULT_SETTINGS
      ).moveType
    ).toBe('FAST');

    // MEDIUM >= 20.000
    expect(
      computeFormulaRecommendation(
        makeStockItem({ avg_monthly_out: 22000, last_month_out: 18000, active_months_count: 4 }),
        DEFAULT_SETTINGS
      ).moveType
    ).toBe('MEDIUM');

    // SLOW_MONTHLY: < 20.000, active >= 4 months
    expect(
      computeFormulaRecommendation(
        makeStockItem({ avg_monthly_out: 8000, last_month_out: 9000, active_months_count: 4 }),
        DEFAULT_SETTINGS
      ).moveType
    ).toBe('SLOW_MONTHLY');

    // SLOW_SEASONAL: < 20.000, active 2-3 months
    expect(
      computeFormulaRecommendation(
        makeStockItem({ avg_monthly_out: 5000, last_month_out: 10000, active_months_count: 3 }),
        DEFAULT_SETTINGS
      ).moveType
    ).toBe('SLOW_SEASONAL');

    // SLOW_RARE: < 20.000, active 1 month
    expect(
      computeFormulaRecommendation(
        makeStockItem({ avg_monthly_out: 2000, last_month_out: 0, active_months_count: 1 }),
        DEFAULT_SETTINGS
      ).moveType
    ).toBe('SLOW_RARE');

    // DEAD_STOCK: 0 total sales in period
    const dead = computeFormulaRecommendation(
      makeStockItem({ net_out_period: 0, avg_monthly_out: 0, last_month_out: 0, active_months_count: 0 }),
      DEFAULT_SETTINGS
    );
    expect(dead.moveType).toBe('DEAD_STOCK');
    expect(dead.jogjaMin).toBe(0);
    expect(dead.semarangMin).toBe(0);
  });

  it('computes MAX_AVG_LAST, AVG_ONLY, and BLENDED warehouse min-stock bases cleanly', () => {
    const spikeItem = makeStockItem({
      jogja_out_monthly: 10000,
      last_month_jogja_out: 40000,
      semarang_out_monthly: 6000,
      last_month_semarang_out: 12000,
      avg_monthly_out: 16000,
      last_month_out: 52000,
    });

    const maxRec = computeFormulaRecommendation(spikeItem, {
      ...DEFAULT_SETTINGS,
      min_stock_basis: 'MAX_AVG_LAST',
    });
    const avgRec = computeFormulaRecommendation(spikeItem, {
      ...DEFAULT_SETTINGS,
      min_stock_basis: 'AVG_ONLY',
    });
    const blendRec = computeFormulaRecommendation(spikeItem, {
      ...DEFAULT_SETTINGS,
      min_stock_basis: 'BLENDED',
    });

    expect(maxRec.jogjaMin).toBe(20000); // 40000 / 30 * 15 = 20000
    expect(avgRec.jogjaMin).toBe(5000); // 10000 / 30 * 15 = 5000
    expect(blendRec.jogjaMin).toBe(12500); // ((10000+40000)/2) / 30 * 15 = 12500
    expect(maxRec.jogjaMinFromAvg).toBe(avgRec.jogjaMin);
    expect(avgRec.jogjaMinFromMax).toBe(maxRec.jogjaMin);
  });

  it('flags negative branch stock cleanly and excludes CUP PRINTING / LID PRINTING from min-stock alarms', () => {
    const neg = analyzeStockProfile(
      makeStockItem({
        jogja_stock: 21000,
        semarang_stock: -50,
        total_stock: 20950,
        jogja_min_stock: 0,
        semarang_min_stock: 0,
      })
    );
    expect(neg.hasNegativeStock).toBe(true);
    expect(neg.smgNegative).toBe(true);
    expect(neg.jogjaNegative).toBe(false);
    expect(neg.negativeNote).toContain('Semarang -50 Pcs');

    const printingRec = computeFormulaRecommendation(
      makeStockItem({
        category_name: 'CUP PRINTING',
        avg_monthly_out: 45000,
        last_month_out: 50000,
        jogja_out_monthly: 25000,
        semarang_out_monthly: 20000,
      }),
      { ...DEFAULT_SETTINGS, buffer_mode: 'TIERED' }
    );
    expect(printingRec.moveType).toBe('FAST');
    expect(printingRec.printingExcluded).toBe(true);
    expect(printingRec.effectiveBufferDays).toBe(0);
    expect(printingRec.jogjaMin).toBe(0);
    expect(printingRec.semarangMin).toBe(0);

    const superFastTiered = computeFormulaRecommendation(
      makeStockItem({
        category_name: 'CUP',
        avg_monthly_out: 80000,
        last_month_out: 90000,
        jogja_out_monthly: 60000,
        last_month_jogja_out: 60000,
        semarang_out_monthly: 30000,
        last_month_semarang_out: 30000,
      }),
      { ...DEFAULT_SETTINGS, buffer_mode: 'TIERED' }
    );
    expect(superFastTiered.effectiveBufferDays).toBe(21);
    expect(superFastTiered.jogjaMin).toBe(42000); // 60000 / 30 * 21 = 42000
  });
});
