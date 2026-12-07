-- Grant table privileges to authenticated role (RLS policies enforce strict row & role isolation)
GRANT USAGE ON SCHEMA public TO anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.branches,
  public.profiles,
  public.categories,
  public.products,
  public.qty_tiers,
  public.category_tier_margins,
  public.product_tier_margin_overrides,
  public.channel_markups,
  public.hpp_change_requests,
  public.hpp_purchase_logs
TO authenticated;
