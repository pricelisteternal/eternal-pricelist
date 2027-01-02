import { Suspense, lazy, useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  Building2,
  CheckSquare,
  ClipboardList,
  Download,
  FileSpreadsheet,
  LogOut,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Settings2,
  Sliders,
  Tags,
  Upload,
  Users,
  Warehouse,
  X,
} from 'lucide-react';
import type {
  AccurateCategoryMapping,
  AppRole,
  Branch,
  HppChangeRequest,
  PricelistPayload,
  PricelistProduct,
  ProductSupplierPrice,
  Profile,
  PurchasingStockWorkspace,
} from './types/pricing';
import {
  checkCurrentSession,
  fallbackPermissionsForRole,
  fetchAccurateMappings,
  fetchAppRoles,
  fetchBranches,
  fetchHppChangeRequests,
  fetchPricelist,
  fetchProductSupplierPrices,
  fetchPurchasingStockWorkspace,
  fetchTeamProfiles,
  signOut,
} from './services/pricelistService';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { LoginView } from './components/LoginView';
import { PricelistCatalog } from './components/PricelistCatalog';
import { AppUpdateBanner } from './components/AppUpdateBanner';
import { formatNumber } from './utils/pricing';
import { analyzeStockProfile } from './utils/purchasing';

const AdminProductsManager = lazy(() =>
  import('./components/AdminProductsManager').then((m) => ({ default: m.AdminProductsManager }))
);
const AdminApprovalQueue = lazy(() =>
  import('./components/AdminApprovalQueue').then((m) => ({ default: m.AdminApprovalQueue }))
);
const AdminHppManager = lazy(() =>
  import('./components/AdminHppManager').then((m) => ({ default: m.AdminHppManager }))
);
const AdminMarginSettings = lazy(() =>
  import('./components/AdminMarginSettings').then((m) => ({ default: m.AdminMarginSettings }))
);
const AdminTeamManager = lazy(() =>
  import('./components/AdminTeamManager').then((m) => ({ default: m.AdminTeamManager }))
);
const AdminHppBeliRecap = lazy(() =>
  import('./components/AdminHppBeliRecap').then((m) => ({ default: m.AdminHppBeliRecap }))
);
const AdminSupplierPrices = lazy(() =>
  import('./components/AdminSupplierPrices').then((m) => ({ default: m.AdminSupplierPrices }))
);
const AdminPurchasingPanel = lazy(() =>
  import('./components/AdminPurchasingPanel').then((m) => ({ default: m.AdminPurchasingPanel }))
);

type AdminTab =
  | 'catalog'
  | 'products'
  | 'approval'
  | 'hpp_recap'
  | 'suppliers'
  | 'hpp'
  | 'margin'
  | 'team'
  | 'stock_monitor'
  | 'stock_transfer'
  | 'stock_setting'
  | 'stock_analytics'
  | 'stock_report';

function defaultTabForProfile(userProfile: Profile | null): AdminTab {
  if (!userProfile) return 'catalog';
  const perms = userProfile.permissions ?? fallbackPermissionsForRole(userProfile.role);
  const canViewPricelist = Boolean(
    perms.can_view_hpp ||
      perms.can_view_crm_price ||
      perms.can_view_sales_price ||
      perms.can_manage_team
  );
  const canViewStock = Boolean(perms.can_view_stock || perms.can_manage_stock);
  if (!canViewPricelist && canViewStock) {
    return 'stock_monitor';
  }
  return 'catalog';
}

interface DeferredInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const COMPACT_VIEWPORT_MQ = '(max-width: 1023px)';
const INSTALL_DISMISS_STORAGE_KEY = 'eternal_install_dismissed';

function useIsCompactViewport(): boolean {
  const [compact, setCompact] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia(COMPACT_VIEWPORT_MQ).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia(COMPACT_VIEWPORT_MQ);
    const update = () => setCompact(mq.matches);
    update();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', update);
      return () => mq.removeEventListener('change', update);
    }
    mq.addListener(update);
    return () => mq.removeListener(update);
  }, []);

  return compact;
}

export function App() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [booting, setBooting] = useState(true);
  const [authRejectMsg, setAuthRejectMsg] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>('catalog');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('eternal_sidebar_open') !== 'false';
    } catch {
      return true;
    }
  });

  const [payload, setPayload] = useState<PricelistPayload | null>(null);
  const [requests, setRequests] = useState<HppChangeRequest[]>([]);
  const [teamProfiles, setTeamProfiles] = useState<Profile[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [appRoles, setAppRoles] = useState<AppRole[]>([]);
  const [accurateMappings, setAccurateMappings] = useState<AccurateCategoryMapping[]>([]);
  const [supplierPrices, setSupplierPrices] = useState<ProductSupplierPrice[]>([]);
  const [stockWorkspace, setStockWorkspace] = useState<PurchasingStockWorkspace | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [preselectedProduct, setPreselectedProduct] = useState<PricelistProduct | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<DeferredInstallPromptEvent | null>(null);
  const [installBannerDismissed, setInstallBannerDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(INSTALL_DISMISS_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [appInstalled, setAppInstalled] = useState(false);

  const isCompactViewport = useIsCompactViewport();
  const isStandaloneApp =
    appInstalled ||
    (typeof window !== 'undefined' &&
      ((typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches) ||
        Boolean((navigator as { standalone?: boolean }).standalone)));
  const showPersistentInstallBanner = isCompactViewport && !isStandaloneApp && !installBannerDismissed;

  const drawerRef = useRef<HTMLDialogElement>(null);
  const installDialogRef = useRef<HTMLDialogElement>(null);
  const drawerId = useId();
  const desktopSidebarId = useId();
  const installTitleId = useId();

  const toggleDesktopSidebar = useCallback(() => {
    setDesktopSidebarOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('eternal_sidebar_open', String(next));
      } catch {
        // Ignore storage errors in restricted environments
      }
      return next;
    });
  }, []);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  const loadWorkspaceData = useCallback(async (userProfile: Profile) => {
    setLoadingData(true);
    setDataError(null);
    try {
      const perms = userProfile.permissions ?? fallbackPermissionsForRole(userProfile.role);
      const canManageTeam = Boolean(perms.can_manage_team);
      const canManageProducts = Boolean(perms.can_edit_hpp);
      const canViewAnyPricelist = Boolean(
        perms.can_view_hpp ||
          perms.can_view_crm_price ||
          perms.can_view_sales_price ||
          canManageTeam
      );
      const canViewStock = Boolean(perms.can_view_stock || perms.can_manage_stock || canManageTeam);
      const canViewSuppliers = Boolean(perms.can_view_supplier_prices || canManageTeam);

      const [
        pricelist,
        reqs,
        team,
        brs,
        rolesList,
        mappingsList,
        supPrices,
        purchasingWs,
      ] = await Promise.all([
        canViewAnyPricelist ? fetchPricelist() : Promise.resolve(null),
        canManageTeam || canManageProducts ? fetchHppChangeRequests() : Promise.resolve([]),
        canManageTeam ? fetchTeamProfiles() : Promise.resolve([]),
        canManageTeam ? fetchBranches() : Promise.resolve([]),
        canManageTeam ? fetchAppRoles() : Promise.resolve([]),
        canManageTeam || canManageProducts ? fetchAccurateMappings() : Promise.resolve([]),
        canViewSuppliers ? fetchProductSupplierPrices() : Promise.resolve([]),
        canViewStock ? fetchPurchasingStockWorkspace(userProfile.role) : Promise.resolve(null),
      ]);

      setPayload(pricelist);
      setRequests(reqs);
      setTeamProfiles(team);
      setBranches(brs);
      setAppRoles(rolesList);
      setAccurateMappings(mappingsList);
      setSupplierPrices(supPrices);
      setStockWorkspace(purchasingWs);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Gagal memuat data.');
    } finally {
      setLoadingData(false);
    }
  }, []);

  const profileIdRef = useRef<string | null>(null);
  profileIdRef.current = profile?.id ?? null;

  useEffect(() => {
    let mounted = true;
    checkCurrentSession()
      .then((res) => {
        if (!mounted) return;
        setProfile(res.profile);
        setAuthRejectMsg(res.rejectedReason);
        if (res.profile) {
          setActiveTab(defaultTabForProfile(res.profile));
          void loadWorkspaceData(res.profile);
        }
      })
      .finally(() => {
        if (mounted) setBooting(false);
      });

    if (!isSupabaseConfigured || !supabase) {
      return () => {
        mounted = false;
      };
    }

    const syncSessionFromStorage = async (nextUserId?: string | null) => {
      if (!mounted) return;
      if (nextUserId === undefined || nextUserId !== profileIdRef.current) {
        const res = await checkCurrentSession();
        if (!mounted) return;
        if ((res.profile?.id ?? null) !== profileIdRef.current) {
          setProfile(res.profile);
          setAuthRejectMsg(res.rejectedReason);
          setActiveTab(defaultTabForProfile(res.profile));
          if (res.profile) {
            void loadWorkspaceData(res.profile);
          } else {
            setPayload(null);
            setRequests([]);
            setTeamProfiles([]);
            setBranches([]);
            setSupplierPrices([]);
            setStockWorkspace(null);
          }
        }
      }
    };

    const { data: authSub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        void syncSessionFromStorage(null);
      } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
        void syncSessionFromStorage(session?.user?.id ?? null);
      }
    });

    const onStorage = (e: StorageEvent) => {
      if (e.key && e.key.includes('auth-token')) {
        void syncSessionFromStorage();
      }
    };
    window.addEventListener('storage', onStorage);

    return () => {
      mounted = false;
      authSub.subscription.unsubscribe();
      window.removeEventListener('storage', onStorage);
    };
  }, [loadWorkspaceData]);

  useEffect(() => {
    const el = drawerRef.current;
    if (!el) return;
    if (drawerOpen && !el.open) {
      el.showModal();
    } else if (!drawerOpen && el.open) {
      el.close();
    }
  }, [drawerOpen]);

  useEffect(() => {
    const el = drawerRef.current;
    if (!el) return;
    const handleClose = () => {
      el.returnValue = '';
      setDrawerOpen(false);
    };
    el.addEventListener('close', handleClose);
    return () => el.removeEventListener('close', handleClose);
  }, []);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e as DeferredInstallPromptEvent);
    };
    const onInstalled = () => {
      setDeferredInstallPrompt(null);
      setAppInstalled(true);
      setInstallBannerDismissed(true);
      try {
        localStorage.setItem(INSTALL_DISMISS_STORAGE_KEY, '1');
      } catch {
        // Ignore storage error
      }
      showToast('Eternal Pricelist berhasil dipasang di perangkat Anda.');
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [showToast]);

  const dismissInstallBanner = useCallback(() => {
    setInstallBannerDismissed(true);
    try {
      localStorage.setItem(INSTALL_DISMISS_STORAGE_KEY, '1');
    } catch {
      // Ignore storage error
    }
  }, []);

  const triggerInstallApp = useCallback(async () => {
    setDrawerOpen(false);
    if (deferredInstallPrompt) {
      const promptEvent = deferredInstallPrompt;
      setDeferredInstallPrompt(null);
      try {
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice.outcome === 'accepted') {
          dismissInstallBanner();
          showToast('Eternal Pricelist sedang dipasang di perangkat Anda.');
        }
        return;
      } catch {
        // Fall back to guide dialog if browser rejects native prompt
      }
    }
    setInstallGuideOpen(true);
  }, [deferredInstallPrompt, dismissInstallBanner, showToast]);

  useEffect(() => {
    const el = installDialogRef.current;
    if (!el) return;
    if (installGuideOpen && !el.open) {
      if (typeof el.showModal === 'function') el.showModal();
      else el.setAttribute('open', '');
    } else if (!installGuideOpen && el.open) {
      if (typeof el.close === 'function') el.close();
      else el.removeAttribute('open');
    }
  }, [installGuideOpen]);

  useEffect(() => {
    const el = installDialogRef.current;
    if (!el) return;
    const handleClose = () => {
      el.returnValue = '';
      setInstallGuideOpen(false);
    };
    el.addEventListener('close', handleClose);
    return () => el.removeEventListener('close', handleClose);
  }, []);

  async function handleLoginSuccess(loggedProfile: Profile) {
    setAuthRejectMsg(null);
    setProfile(loggedProfile);
    setActiveTab(defaultTabForProfile(loggedProfile));
    await loadWorkspaceData(loggedProfile);
  }

  async function handleLogout() {
    setDrawerOpen(false);
    await signOut();
    setProfile(null);
    setPayload(null);
    setRequests([]);
    setTeamProfiles([]);
    setBranches([]);
    setSupplierPrices([]);
    setStockWorkspace(null);
    setActiveTab('catalog');
  }

  if (booting) {
    return (
      <main className="flex min-h-dvh items-center justify-center">
        <p className="text-sm font-medium text-[var(--ink-muted)]">Memuat sistem...</p>
      </main>
    );
  }

  if (!profile) {
    return (
      <>
        <AppUpdateBanner />
        <LoginView
          initialError={authRejectMsg}
          onSuccess={(p) => void handleLoginSuccess(p)}
        />
      </>
    );
  }

  const userPerms = profile.permissions ?? fallbackPermissionsForRole(profile.role);
  const isFullAdmin = Boolean(userPerms.can_manage_team);
  const canManageProducts = Boolean(userPerms.can_edit_hpp);
  const canApproveHpp = Boolean(userPerms.can_edit_hpp);
  const canManageMargins = Boolean(userPerms.can_manage_margins);
  const canViewAnyPricelist = Boolean(
    userPerms.can_view_hpp ||
      userPerms.can_view_crm_price ||
      userPerms.can_view_sales_price ||
      isFullAdmin
  );
  const canViewStock = Boolean(
    userPerms.can_view_stock || userPerms.can_manage_stock || isFullAdmin
  );
  const canManageStock = Boolean(userPerms.can_manage_stock || isFullAdmin);
  const canViewSupplierPrices = Boolean(userPerms.can_view_supplier_prices || isFullAdmin);

  const pendingApprovalCount = requests.filter((r) => r.status === 'PENDING').length;
  const totalProducts = payload?.products.length ?? 0;
  const missingHppCount =
    payload?.products.filter((p) => (p.hpp_beli ?? 0) <= 0).length ?? 0;
  const activeTeamCount = teamProfiles.filter((t) => t.is_active).length;

  const stockAlertCounts = (() => {
    let buy = 0;
    let transfer = 0;
    let negative = 0;
    for (const item of stockWorkspace?.items ?? []) {
      const a = analyzeStockProfile(item);
      if (a.hasNegativeStock) negative += 1;
      if (a.action === 'BUY') buy += 1;
      else if (a.action === 'TRANSFER') transfer += 1;
    }
    return { buy, transfer, negative };
  })();

  type SidebarNavItem = {
    id: AdminTab;
    label: string;
    icon: typeof Tags;
    badge?: number;
    badgeTone?: 'amber' | 'red';
  };

  const pricelistNavItems: SidebarNavItem[] = [];
  if (canViewAnyPricelist) {
    pricelistNavItems.push({
      id: 'catalog',
      label: isFullAdmin ? 'Master Pricelist' : `Pricelist ${profile.role}`,
      icon: Tags,
    });
  }
  if (canManageProducts) {
    pricelistNavItems.push({
      id: 'products',
      label: isFullAdmin ? 'Master Produk' : 'Setting Produk',
      icon: Package,
    });
  }
  if (canApproveHpp) {
    pricelistNavItems.push({
      id: 'approval',
      label: 'Approval Harga',
      icon: CheckSquare,
      badge: pendingApprovalCount,
    });
  }
  if (isFullAdmin) {
    pricelistNavItems.push(
      { id: 'hpp_recap', label: 'Rekap HPP Beli', icon: FileSpreadsheet },
      { id: 'hpp', label: 'Import / Sync Accurate', icon: Upload }
    );
  }
  if (canManageMargins) {
    pricelistNavItems.push({ id: 'margin', label: 'Setting Margin & %', icon: Sliders });
  }
  if (isFullAdmin) {
    pricelistNavItems.push({ id: 'team', label: 'Kelola Tim & Cabang', icon: Users });
  }

  const purchasingNavItems: SidebarNavItem[] = [];
  if (canViewStock) {
    purchasingNavItems.push(
      {
        id: 'stock_monitor',
        label: 'Monitoring Stok & Belanja',
        icon: Warehouse,
        badge: canManageStock ? stockAlertCounts.buy : undefined,
        badgeTone: 'red',
      },
      {
        id: 'stock_transfer',
        label: 'Peluang Transfer Gudang',
        icon: ArrowLeftRight,
        badge: stockAlertCounts.transfer,
        badgeTone: 'amber',
      }
    );
    if (canManageStock) {
      purchasingNavItems.push(
        { id: 'stock_setting', label: 'Setting Min Stok & Gerak', icon: Settings2 },
        { id: 'stock_analytics', label: 'Analisa 6 Bln & Rumus', icon: BarChart3 }
      );
    }
    purchasingNavItems.push({
      id: 'stock_report',
      label: 'Laporan Stok & Rekap',
      icon: ClipboardList,
    });
  }
  if (canViewSupplierPrices) {
    purchasingNavItems.push({
      id: 'suppliers',
      label: 'Harga Supplier',
      icon: Building2,
    });
  }

  const navItems = [...pricelistNavItems, ...purchasingNavItems];
  const hasSidebarTabs = navItems.length > 1;

  function selectTab(tab: AdminTab) {
    setActiveTab(tab);
    setDrawerOpen(false);
  }

  function renderSidebarContent(activeProfile: Profile, inDrawer = false) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        {/* Brand Header (Tetap di atas) */}
        <div className="flex shrink-0 items-center justify-between gap-2 px-5 pt-5 pb-3">
          <div className="flex items-center gap-2.5">
            <img
              src="./icons/icon-192.png"
              alt="Logo Eternal"
              className="h-9 w-9 shrink-0 rounded-xl border border-[var(--border-subtle)] bg-white p-0.5 object-contain shadow-xs"
            />
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-bold tracking-tight text-[var(--ink-primary)]">
                  Eternal
                </span>
                {!isSupabaseConfigured && (
                  <span className="rounded-full bg-[var(--warn-50)] px-1.5 py-0.5 text-[9px] font-bold text-[var(--warn-700)]">
                    DEMO
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[var(--ink-muted)]">Pricelist Internal</p>
            </div>
          </div>

          {inDrawer && (
            <button
              type="button"
              aria-label="Tutup menu"
              autoFocus
              onClick={() => setDrawerOpen(false)}
              className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Menu Navigasi (Scrollable saat daftar menu melebihi tinggi layar) */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-2">
          {hasSidebarTabs ? (
            <nav aria-label="Menu Kontrol" className="space-y-4">
              {pricelistNavItems.length > 0 && (
                <div className="space-y-1">
                  <p className="px-2.5 pb-1 text-[11px] font-bold tracking-wider text-[var(--ink-muted)] uppercase">
                    Menu Kontrol
                  </p>
                  {pricelistNavItems.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={active ? 'page' : undefined}
                        onClick={() => selectTab(item.id)}
                        className={`flex min-h-10 w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[13px] transition ${
                          active
                            ? 'bg-white font-bold text-[var(--brand-700)] shadow-xs ring-1 ring-black/[0.06]'
                            : 'font-medium text-[var(--ink-secondary)] hover:bg-black/[0.04] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <Icon
                            className={`h-4 w-4 shrink-0 ${
                              active ? 'text-[var(--brand-700)]' : 'text-[var(--ink-muted)]'
                            }`}
                            aria-hidden="true"
                          />
                          {item.label}
                        </span>
                        {item.badge !== undefined && item.badge > 0 && (
                          <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-bold text-amber-950">
                            {formatNumber(item.badge)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {purchasingNavItems.length > 0 && (
                <div className="space-y-1">
                  <p className="px-2.5 pb-1 text-[11px] font-bold tracking-wider text-[var(--brand-700)] uppercase">
                    Sub Pembelian
                  </p>
                  {purchasingNavItems.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    const badgeClass =
                      item.badgeTone === 'red'
                        ? 'bg-red-600 text-white'
                        : 'bg-amber-400 text-amber-950';
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={active ? 'page' : undefined}
                        onClick={() => selectTab(item.id)}
                        className={`flex min-h-10 w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[13px] transition ${
                          active
                            ? 'bg-white font-bold text-[var(--brand-700)] shadow-xs ring-1 ring-black/[0.06]'
                            : 'font-medium text-[var(--ink-secondary)] hover:bg-black/[0.04] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <Icon
                            className={`h-4 w-4 shrink-0 ${
                              active ? 'text-[var(--brand-700)]' : 'text-[var(--ink-muted)]'
                            }`}
                            aria-hidden="true"
                          />
                          {item.label}
                        </span>
                        {item.badge !== undefined && item.badge > 0 && (
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${badgeClass}`}>
                            {formatNumber(item.badge)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {!isStandaloneApp && (
                <button
                  type="button"
                  onClick={() => void triggerInstallApp()}
                  className="flex min-h-10 w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-medium text-[var(--ink-secondary)] transition hover:bg-black/[0.04] hover:text-[var(--ink-primary)]"
                >
                  <Download className="h-4 w-4 shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />
                  Instal Aplikasi
                </button>
              )}
            </nav>
          ) : (
            <nav aria-label="Navigasi Pengguna" className="space-y-1">
              <p className="px-2.5 pb-1 text-[11px] font-bold tracking-wider text-[var(--ink-muted)] uppercase">
                Katalog Harga
              </p>
              <button
                type="button"
                aria-current="page"
                onClick={() => setDrawerOpen(false)}
                className="flex min-h-10 w-full items-center gap-2.5 rounded-xl bg-white px-3 py-2 text-left text-[13px] font-bold text-[var(--brand-700)] shadow-xs ring-1 ring-black/[0.06]"
              >
                <Tags className="h-4 w-4 text-[var(--brand-700)]" aria-hidden="true" />
                Pricelist {activeProfile.role}
              </button>

              {!isStandaloneApp && (
                <button
                  type="button"
                  onClick={() => void triggerInstallApp()}
                  className="flex min-h-10 w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-medium text-[var(--ink-secondary)] transition hover:bg-black/[0.04] hover:text-[var(--ink-primary)]"
                >
                  <Download className="h-4 w-4 shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />
                  Instal Aplikasi
                </button>
              )}
            </nav>
          )}
        </div>

        {/* Kartu Profil & Aksi Bawah Sidebar (Tetap di bawah, tidak terpotong) */}
        <div className="shrink-0 space-y-2.5 border-t border-[var(--border-subtle)] px-4 pt-3 pb-4">
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-white p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-xs font-bold text-[var(--ink-primary)]">
                {activeProfile.nama}
              </p>
              <span className="shrink-0 rounded-full bg-[var(--brand-50)] px-2 py-0.5 text-[10px] font-bold text-[var(--brand-700)]">
                {activeProfile.role}
              </span>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-[var(--ink-muted)]">
              @{activeProfile.username}
              {activeProfile.branch_name ? ` • ${activeProfile.branch_name}` : ''}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={loadingData}
              onClick={() => void loadWorkspaceData(activeProfile)}
              className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-white px-2.5 py-1.5 text-xs font-semibold text-[var(--ink-primary)] transition hover:bg-[var(--bg-subtle)] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-[var(--ink-muted)] ${loadingData ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </button>

            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-white px-2.5 py-1.5 text-xs font-semibold text-[var(--danger-600)] transition hover:bg-[var(--danger-50)]"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Keluar
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-[var(--bg-page)] lg:flex">
      <AppUpdateBanner />
      <a href="#main-content" className="skip-link visually-hidden">
        Lewati ke konten utama
      </a>

      {/* Sidebar Kiri untuk Desktop (>= 1024px) - Instant zero-reflow toggle */}
      <aside
        id={desktopSidebarId}
        aria-hidden={!desktopSidebarOpen}
        className={
          desktopSidebarOpen
            ? 'hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-64 lg:shrink-0 lg:flex-col lg:overflow-hidden lg:border-r lg:border-[var(--border-subtle)] lg:bg-[var(--bg-sidebar)]'
            : 'hidden'
        }
      >
        {renderSidebarContent(profile, false)}
      </aside>

      {/* Drawer Navigasi Slide untuk Layar Kecil (< 1024px) */}
      <dialog
        ref={drawerRef}
        id={drawerId}
        aria-label="Menu navigasi"
        className="drawer-dialog"
        onClick={(e) => {
          if (e.target === drawerRef.current) setDrawerOpen(false);
        }}
      >
        {renderSidebarContent(profile, true)}
      </dialog>

      {/* Area Konten Utama */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Header Ringkas Solid (Tanpa backdrop-blur agar ringan di GPU) */}
        <header className="sticky top-0 z-10 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex w-full items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                aria-label="Buka menu"
                aria-expanded={drawerOpen}
                aria-controls={drawerId}
                onClick={() => setDrawerOpen(true)}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-white text-[var(--ink-primary)] transition hover:bg-[var(--bg-subtle)] lg:hidden"
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </button>

              <button
                type="button"
                aria-label={desktopSidebarOpen ? 'Tutup sidebar' : 'Buka sidebar'}
                aria-expanded={desktopSidebarOpen}
                aria-controls={desktopSidebarId}
                title={desktopSidebarOpen ? 'Geser tutup sidebar' : 'Geser buka sidebar'}
                onClick={toggleDesktopSidebar}
                className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-white text-[var(--ink-muted)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] lg:flex"
              >
                {desktopSidebarOpen ? (
                  <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
                )}
              </button>

              <div className="min-w-0">
                <h1 className="truncate text-lg font-bold tracking-tight text-[var(--ink-primary)] sm:text-xl">
                  {hasSidebarTabs
                    ? navItems.find((i) => i.id === activeTab)?.label ?? navItems[0].label
                    : `Pricelist ${profile.role}`}
                </h1>
                <p className="truncate text-xs text-[var(--ink-muted)]">
                  Portal Harga Internal Eternal • {profile.nama}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 lg:hidden">
              <button
                type="button"
                disabled={loadingData}
                onClick={() => void loadWorkspaceData(profile)}
                aria-label="Refresh data"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-white text-[var(--ink-primary)]"
              >
                <RefreshCw
                  className={`h-4 w-4 ${loadingData ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>
        </header>

        {toastMsg && (
          <div aria-live="polite" className="w-full px-4 pt-3 sm:px-6 lg:px-8">
            <div className="rounded-2xl border border-emerald-200 bg-[var(--brand-50)] px-4 py-2.5 text-xs font-semibold text-[var(--brand-700)]">
              {toastMsg}
            </div>
          </div>
        )}

        <main
          id="main-content"
          tabIndex={-1}
          className={`w-full min-w-0 flex-1 space-y-4 px-4 py-5 sm:px-6 lg:px-8 ${
            showPersistentInstallBanner ? 'pb-28 lg:pb-5' : ''
          }`}
        >
          {dataError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-4 rounded-2xl border border-red-200 bg-[var(--danger-50)] p-4 text-sm text-[var(--danger-600)]"
            >
              <span className="font-medium">{dataError}</span>
              <button
                type="button"
                onClick={() => void loadWorkspaceData(profile)}
                className="rounded-xl border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold"
              >
                Coba Lagi
              </button>
            </div>
          )}

          {/* Ringkasan Angka Real-Time hanya di Master Pricelist Administrator */}
          {isFullAdmin && payload && activeTab === 'catalog' && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <button
                type="button"
                onClick={() => setActiveTab('catalog')}
                className="apple-card p-4 text-left transition hover:border-black/15"
              >
                <p className="text-[11px] font-semibold text-[var(--ink-muted)]">Total Produk</p>
                <p className="tabular-nums mt-1 text-2xl font-bold text-[var(--ink-primary)]">
                  {totalProducts}
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                  {payload.categories.length} kategori • {payload.tiers.length} tier
                </p>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('hpp')}
                className="apple-card p-4 text-left transition hover:border-black/15"
              >
                <p className="text-[11px] font-semibold text-[var(--ink-muted)]">
                  HPP Belum Diisi
                </p>
                <p className="tabular-nums mt-1 text-2xl font-bold text-[var(--warn-700)]">
                  {missingHppCount}
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                  Import dari Accurate
                </p>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('approval')}
                className="apple-card p-4 text-left transition hover:border-black/15"
              >
                <p className="text-[11px] font-semibold text-[var(--ink-muted)]">
                  Menunggu Approval
                </p>
                <p className="tabular-nums mt-1 text-2xl font-bold text-[var(--brand-700)]">
                  {pendingApprovalCount}
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                  Usulan ubah harga beli
                </p>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('team')}
                className="apple-card p-4 text-left transition hover:border-black/15"
              >
                <p className="text-[11px] font-semibold text-[var(--ink-muted)]">Tim Aktif</p>
                <p className="tabular-nums mt-1 text-2xl font-bold text-[var(--ink-primary)]">
                  {activeTeamCount}
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                  {branches.length} cabang terdaftar
                </p>
              </button>
            </div>
          )}

          {/* Banner Pengingat Stok Menipis / Peluang Transfer / Stok Minus untuk Pembelian & Administrator */}
          {canManageStock &&
            stockWorkspace &&
            (stockAlertCounts.buy > 0 ||
              stockAlertCounts.transfer > 0 ||
              stockAlertCounts.negative > 0) && (
              <div
                role="region"
                aria-label="Notifikasi stok menipis Sub Pembelian"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50/90 px-4 py-3 text-xs text-amber-950"
              >
                <div className="flex items-center gap-2.5">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
                  <div>
                    <span className="font-bold">Peringatan Stok Sub Pembelian: </span>
                    {stockAlertCounts.buy > 0 && (
                      <span>
                        <strong className="text-red-700">
                          {formatNumber(stockAlertCounts.buy)} barang menipis
                        </strong>{' '}
                        perlu dipesan
                      </span>
                    )}
                    {stockAlertCounts.buy > 0 && stockAlertCounts.transfer > 0 && ' • '}
                    {stockAlertCounts.transfer > 0 && (
                      <span>
                        <strong className="text-amber-800">
                          {formatNumber(stockAlertCounts.transfer)} barang bisa transfer antar gudang
                        </strong>{' '}
                        tanpa harus PO baru
                      </span>
                    )}
                    {(stockAlertCounts.buy > 0 || stockAlertCounts.transfer > 0) &&
                      stockAlertCounts.negative > 0 &&
                      ' • '}
                    {stockAlertCounts.negative > 0 && (
                      <span>
                        <strong className="text-rose-700">
                          {formatNumber(stockAlertCounts.negative)} barang stok minus (&lt; 0)
                        </strong>{' '}
                        di gudang
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {(stockAlertCounts.buy > 0 || stockAlertCounts.negative > 0) &&
                    activeTab !== 'stock_monitor' && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('stock_monitor')}
                        className="rounded-xl bg-red-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-red-700"
                      >
                        Cek Monitoring Stok ({formatNumber(stockAlertCounts.buy + stockAlertCounts.negative)})
                      </button>
                    )}
                  {stockAlertCounts.transfer > 0 && activeTab !== 'stock_transfer' && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('stock_transfer')}
                      className="rounded-xl bg-amber-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-amber-700"
                    >
                      Cek Transfer ({formatNumber(stockAlertCounts.transfer)})
                    </button>
                  )}
                </div>
              </div>
            )}

          {loadingData && !payload && !stockWorkspace ? (
            <div className="apple-card p-12 text-center text-sm text-[var(--ink-muted)]">
              Mengambil data workspace terbaru...
            </div>
          ) : (
            <>
              {payload && (!hasSidebarTabs || activeTab === 'catalog') && (
                <PricelistCatalog
                  payload={payload}
                  onNotify={showToast}
                  onRequestHppEdit={
                    canManageProducts
                      ? (prod) => {
                          setPreselectedProduct(prod);
                          setActiveTab('products');
                        }
                      : undefined
                  }
                />
              )}

              {hasSidebarTabs && activeTab !== 'catalog' && (
                <Suspense
                  fallback={
                    <div className="apple-card p-10 text-center text-xs text-[var(--ink-muted)]">
                      Memuat halaman...
                    </div>
                  }
                >
                  {payload && activeTab === 'products' && canManageProducts && (
                    <AdminProductsManager
                      payload={payload}
                      mappings={accurateMappings}
                      preselectedProduct={preselectedProduct}
                      onClearPreselected={() => setPreselectedProduct(null)}
                      onSaved={async (msg) => {
                        showToast(msg);
                        await loadWorkspaceData(profile);
                      }}
                    />
                  )}

                  {payload && activeTab === 'approval' && canApproveHpp && (
                    <AdminApprovalQueue
                      requests={requests}
                      loading={loadingData}
                      products={payload.products}
                      categories={payload.categories}
                      onRefresh={() => loadWorkspaceData(profile)}
                      onDecided={async (msg) => {
                        showToast(msg);
                        await loadWorkspaceData(profile);
                      }}
                      onProductSaved={async (msg) => {
                        showToast(msg);
                        await loadWorkspaceData(profile);
                      }}
                    />
                  )}

                  {payload && activeTab === 'hpp_recap' && isFullAdmin && (
                    <AdminHppBeliRecap payload={payload} />
                  )}

                  {activeTab === 'suppliers' && canViewSupplierPrices && (
                    <AdminSupplierPrices
                      payload={payload}
                      stockWorkspace={stockWorkspace}
                      supplierPrices={supplierPrices}
                      loading={loadingData}
                      onSynced={async (msg) => {
                        showToast(msg);
                        await loadWorkspaceData(profile);
                      }}
                    />
                  )}

                  {payload && activeTab === 'hpp' && isFullAdmin && (
                    <AdminHppManager
                      payload={payload}
                      preselectedProduct={preselectedProduct}
                      onClearPreselected={() => setPreselectedProduct(null)}
                      onSubmitted={async (msg) => {
                        showToast(msg);
                        await loadWorkspaceData(profile);
                      }}
                    />
                  )}

                  {payload && activeTab === 'margin' && canManageMargins && (
                    <AdminMarginSettings
                      payload={payload}
                      onSaved={async (msg) => {
                        showToast(msg);
                        await loadWorkspaceData(profile);
                      }}
                    />
                  )}

                  {activeTab === 'team' && isFullAdmin && (
                    <AdminTeamManager
                      profiles={teamProfiles}
                      branches={branches}
                      roles={appRoles}
                      currentUserId={profile.id}
                      loading={loadingData}
                      onRefresh={() => loadWorkspaceData(profile)}
                      onUpdated={async (msg) => {
                        showToast(msg);
                        await loadWorkspaceData(profile);
                      }}
                    />
                  )}

                  {(activeTab === 'stock_monitor' ||
                    activeTab === 'stock_transfer' ||
                    activeTab === 'stock_setting' ||
                    activeTab === 'stock_analytics' ||
                    activeTab === 'stock_report') &&
                    canViewStock && (
                      <AdminPurchasingPanel
                        mode={
                          activeTab === 'stock_setting' || activeTab === 'stock_analytics'
                            ? canManageStock
                              ? activeTab
                              : 'stock_monitor'
                            : activeTab
                        }
                        workspace={stockWorkspace}
                        loading={loadingData}
                        onRefresh={() => loadWorkspaceData(profile)}
                        onUpdated={async (msg) => {
                          showToast(msg);
                          await loadWorkspaceData(profile);
                        }}
                        onNavigateTab={(tab) => selectTab(tab)}
                      />
                    )}
                </Suspense>
              )}
            </>
          )}
        </main>
      </div>

      {/* Notifikasi Persisten Instal Aplikasi (HP & Tablet) — hanya tutup saat klik Instal atau Batal */}
      {showPersistentInstallBanner && (
        <aside
          aria-label="Notifikasi instalasi aplikasi"
          className="fixed inset-x-3 bottom-3 z-30 mx-auto max-w-md rounded-2xl border border-[var(--border-strong)] bg-white p-3.5 shadow-lg lg:hidden"
        >
          <div className="flex items-center gap-3">
            <img
              src="./icons/icon-192.png"
              alt="Logo Eternal Pricelist"
              className="h-11 w-11 shrink-0 rounded-xl border border-[var(--border-subtle)] bg-white p-0.5 object-contain"
            />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-[var(--ink-primary)]">
                Instal Eternal Pricelist
              </p>
              <p className="mt-0.5 text-[11px] leading-snug text-[var(--ink-muted)]">
                Pasang di layar utama HP/Tablet untuk akses cepat layar penuh.
              </p>
            </div>
          </div>
          <div className="mt-3 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={dismissInstallBanner}
              className="min-h-9 rounded-xl border border-[var(--border-strong)] bg-white px-4 py-1.5 text-xs font-semibold text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={() => void triggerInstallApp()}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[var(--brand-700)] px-4 py-1.5 text-xs font-bold text-white hover:bg-[var(--brand-600)]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Instal
            </button>
          </div>
        </aside>
      )}

      {/* Modal Panduan Pasang Aplikasi PWA di HP & Tablet */}
      <dialog
        ref={installDialogRef}
        aria-labelledby={installTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onClick={(e) => {
          if (e.target === installDialogRef.current) setInstallGuideOpen(false);
        }}
      >
        <div className="space-y-4 p-5">
          <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
            <div className="flex items-center gap-2.5">
              <img
                src="./icons/icon-192.png"
                alt="Ikon Aplikasi Eternal Pricelist"
                className="h-10 w-10 rounded-xl border border-[var(--border-subtle)] bg-white p-0.5 object-contain shadow-xs"
              />
              <div>
                <h2 id={installTitleId} className="text-base font-bold text-[var(--ink-primary)]">
                  Pasang Eternal Pricelist di HP &amp; Tablet
                </h2>
                <p className="text-xs text-[var(--ink-muted)]">
                  Buka layar penuh seperti aplikasi tanpa instalasi ulang saat harga update.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setInstallGuideOpen(false)}
              aria-label="Tutup panduan pasang aplikasi"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-track)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="space-y-3 text-xs text-[var(--ink-secondary)]">
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-page)] p-3.5 space-y-1.5">
              <p className="font-bold text-[var(--ink-primary)]">Android (HP &amp; Tablet — Google Chrome)</p>
              <ol className="list-decimal space-y-1 pl-4">
                <li>Ketuk ikon menu <strong>⋮</strong> di pojok kanan atas Chrome.</li>
                <li>Pilih <strong>Instal aplikasi</strong> (atau <strong>Tambahkan ke layar utama</strong>).</li>
                <li>Ketuk <strong>Instal</strong> — ikon Eternal langsung muncul di layar utama.</li>
              </ol>
            </div>

            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-page)] p-3.5 space-y-1.5">
              <p className="font-bold text-[var(--ink-primary)]">iPhone &amp; iPad (Safari)</p>
              <ol className="list-decimal space-y-1 pl-4">
                <li>Buka halaman ini lewat browser <strong>Safari</strong>.</li>
                <li>Ketuk ikon <strong>Bagikan</strong> (kotak dengan panah ke atas).</li>
                <li>Pilih <strong>Tambah ke Layar Utama</strong>, lalu ketuk <strong>Tambah</strong>.</li>
              </ol>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setInstallGuideOpen(false)}
            className="min-h-10 w-full rounded-xl bg-[var(--brand-700)] px-4 py-2 text-xs font-bold text-white hover:bg-[var(--brand-600)]"
          >
            Mengerti
          </button>
        </div>
      </dialog>
    </div>
  );
}

export default App;
