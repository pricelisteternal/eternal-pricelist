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
    qty_out_raw_period: 100000,
    transfer_out_period: 10000,
    net_out_period: 90000,
    avg_monthly_out: 15000,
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
  fast_monthly_min: 20000,
  dead_stock_days: 90,
  target_buffer_days: 14,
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

  it('computes SUPER_FAST, FAST, and DEAD_STOCK recommendations from Accurate averages', () => {
    const superFast = computeFormulaRecommendation(
      makeStockItem({
        avg_monthly_out: 80000,
        jogja_out_monthly: 50000,
        semarang_out_monthly: 30000,
        active_months_count: 6,
      }),
      DEFAULT_SETTINGS
    );
    expect(superFast.moveType).toBe('SUPER_FAST');
    expect(superFast.jogjaMin).toBeGreaterThan(0);
    expect(superFast.semarangMin).toBeGreaterThan(0);

    const dead = computeFormulaRecommendation(
      makeStockItem({
        avg_monthly_out: 500,
        days_since_last_out: 120,
      }),
      DEFAULT_SETTINGS
    );
    expect(dead.moveType).toBe('DEAD_STOCK');
    expect(dead.jogjaMin).toBe(0);
    expect(dead.semarangMin).toBe(0);
  });
});
