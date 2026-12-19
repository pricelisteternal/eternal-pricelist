import { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';

const CHECK_INTERVAL_MS = 60_000;

async function forceRefreshApp() {
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(
        keys.filter((k) => k.startsWith('eternal-pricelist-')).map((k) => window.caches.delete(k))
      );
    }
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg?.update().catch(() => {});
    }
  } finally {
    window.location.reload();
  }
}

/**
 * Checks ./version.json & Service Worker events in production and renders
 * a persistent refresh banner whenever a newer deploy is live on GitHub Pages / PWA.
 */
export function AppUpdateBanner() {
  const [updateReady, setUpdateReady] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [reloading, setReloading] = useState(false);

  useEffect(() => {
    const onSwUpdate = () => setUpdateReady(true);
    window.addEventListener('eternal-app-update', onSwUpdate);

    if (!import.meta.env.PROD) {
      return () => {
        window.removeEventListener('eternal-app-update', onSwUpdate);
      };
    }

    const currentVersion = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '';
    let active = true;

    const checkRemoteVersion = async () => {
      if (!active || !currentVersion) return;
      try {
        const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { version?: string };
        if (data?.version && data.version !== currentVersion && active) {
          setUpdateReady(true);
        }
      } catch {
        // Offline or transient network error; retry on next focus/interval
      }
    };

    const initialTimer = window.setTimeout(() => {
      void checkRemoteVersion();
    }, 3000);
    const interval = window.setInterval(() => {
      void checkRemoteVersion();
    }, CHECK_INTERVAL_MS);

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void checkRemoteVersion();
      }
    };
    window.addEventListener('focus', onVisibilityOrFocus);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);

    return () => {
      active = false;
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
      window.removeEventListener('eternal-app-update', onSwUpdate);
      window.removeEventListener('focus', onVisibilityOrFocus);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
    };
  }, []);

  if (!updateReady || dismissed) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-3 top-3 z-50 mx-auto max-w-xl rounded-2xl border border-emerald-300 bg-white px-4 py-3 shadow-lg"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold text-[var(--brand-700)]">
            Update Baru Tersedia
          </p>
          <p className="mt-0.5 text-[11px] leading-snug text-[var(--ink-secondary)]">
            Sistem Eternal Pricelist baru saja diperbarui. Klik Muat Ulang agar tampilan &amp; aturan harga terbaru aktif.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={reloading}
            onClick={() => {
              setReloading(true);
              void forceRefreshApp();
            }}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[var(--brand-700)] px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-[var(--brand-600)] disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${reloading ? 'animate-spin' : ''}`} aria-hidden="true" />
            {reloading ? 'Memuat...' : 'Muat Ulang'}
          </button>
          <button
            type="button"
            aria-label="Tutup notifikasi update"
            disabled={reloading}
            onClick={() => setDismissed(true)}
            className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
