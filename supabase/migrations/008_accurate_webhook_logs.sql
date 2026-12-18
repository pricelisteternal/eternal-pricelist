-- ============================================================================
-- Migration 008: Log Webhook Real-Time & Jadwal Cadangan Harian Accurate
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.accurate_webhook_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trigger_source TEXT NOT NULL CHECK (trigger_source IN ('WEBHOOK', 'CRON', 'PING')),
  event_type TEXT NOT NULL,
  reference_no TEXT,
  queued_count INTEGER NOT NULL DEFAULT 0,
  new_products_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'SUCCESS' CHECK (status IN ('SUCCESS', 'IGNORED', 'ERROR')),
  summary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_awl_created_at ON public.accurate_webhook_logs(created_at DESC);

ALTER TABLE public.accurate_webhook_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can view accurate_webhook_logs" ON public.accurate_webhook_logs;
CREATE POLICY "Admins can view accurate_webhook_logs"
  ON public.accurate_webhook_logs FOR SELECT TO authenticated
  USING (public.is_admin());

GRANT SELECT ON public.accurate_webhook_logs TO authenticated;
GRANT ALL ON public.accurate_webhook_logs TO service_role;
