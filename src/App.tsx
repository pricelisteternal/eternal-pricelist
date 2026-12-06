import { useCallback, useEffect, useState } from 'react';
import {
  CheckSquare,
  LogOut,
  RefreshCw,
  Sliders,
  Tags,
  Upload,
  Users,
} from 'lucide-react';
import type {
  Branch,
  HppChangeRequest,
  PricelistPayload,
  PricelistProduct,
  Profile,
} from './types/pricing';
import {
  fetchBranches,
  fetchCurrentProfile,
  fetchHppChangeRequests,
  fetchPricelist,
  fetchTeamProfiles,
  signOut,
} from './services/pricelistService';
import { isSupabaseConfigured } from './lib/supabase';
import { LoginView } from './components/LoginView';
import { PricelistCatalog } from './components/PricelistCatalog';
import { AdminApprovalQueue } from './components/AdminApprovalQueue';
import { AdminHppManager } from './components/AdminHppManager';
import { AdminMarginSettings } from './components/AdminMarginSettings';
import { AdminTeamManager } from './components/AdminTeamManager';

type AdminTab = 'catalog' | 'approval' | 'hpp' | 'margin' | 'team';

export function App() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [booting, setBooting] = useState(true);
  const [activeTab, setActiveTab] = useState<AdminTab>('catalog');

  const [payload, setPayload] = useState<PricelistPayload | null>(null);
  const [requests, setRequests] = useState<HppChangeRequest[]>([]);
  const [teamProfiles, setTeamProfiles] = useState<Profile[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [preselectedProduct, setPreselectedProduct] = useState<PricelistProduct | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  const loadWorkspaceData = useCallback(async (userProfile: Profile) => {
    setLoadingData(true);
    setDataError(null);
    try {
      const pricelist = await fetchPricelist();
      setPayload(pricelist);

      if (userProfile.role === 'ADMINISTRATOR') {
        const [reqs, team, brs] = await Promise.all([
          fetchHppChangeRequests(),
          fetchTeamProfiles(),
          fetchBranches(),
        ]);
        setRequests(reqs);
        setTeamProfiles(team);
        setBranches(brs);
      }
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Gagal memuat data pricelist.');
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    fetchCurrentProfile()
      .then((p) => {
        if (!mounted) return;
        setProfile(p);
        if (p) {
          void loadWorkspaceData(p);
        }
      })
      .finally(() => {
        if (mounted) setBooting(false);
      });
    return () => {
      mounted = false;
    };
  }, [loadWorkspaceData]);

  async function handleLoginSuccess(loggedProfile: Profile) {
    setProfile(loggedProfile);
    setActiveTab('catalog');
    await loadWorkspaceData(loggedProfile);
  }

  async function handleLogout() {
    await signOut();
    setProfile(null);
    setPayload(null);
    setRequests([]);
    setTeamProfiles([]);
    setBranches([]);
    setActiveTab('catalog');
  }

  if (booting) {
    return (
      <main className="flex min-h-dvh items-center justify-center">
        <p className="text-sm font-semibold text-[var(--ink-secondary)]">Memuat sistem...</p>
      </main>
    );
  }

  if (!profile) {
    return <LoginView onSuccess={(p) => void handleLoginSuccess(p)} />;
  }

  const isAdmin = profile.role === 'ADMINISTRATOR';
  const pendingApprovalCount = requests.filter((r) => r.status === 'PENDING').length;

  return (
    <div className="min-h-dvh bg-[var(--bg-page)]">
      <a href="#main-content" className="skip-link visually-hidden">
        Lewati ke konten utama
      </a>

      <header className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-[var(--brand-600)]" />
              <span className="text-xs font-bold tracking-wider text-[var(--brand-700)] uppercase">
                Eternal Internal Pricelist
              </span>
              {!isSupabaseConfigured && (
                <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                  PREVIEW LOKAL
                </span>
              )}
            </div>
            <h1 className="text-xl font-extrabold tracking-tight text-[var(--ink-primary)]">
              {profile.nama}
            </h1>
          </div>

          <div className="flex items-center gap-3">
            <div className="text-right text-xs">
              <span className="inline-block rounded-md bg-[var(--brand-50)] px-2.5 py-1 font-bold text-[var(--brand-700)]">
                {profile.role}
              </span>
              {profile.branch_name && (
                <span className="ml-1.5 inline-block rounded-md bg-[var(--bg-subtle)] px-2.5 py-1 font-semibold text-[var(--ink-secondary)]">
                  {profile.branch_name}
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={loadingData}
              onClick={() => void loadWorkspaceData(profile)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loadingData ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </button>

            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--danger-600)] hover:bg-[var(--danger-50)]"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Keluar
            </button>
          </div>
        </div>

        {isAdmin && (
          <nav
            aria-label="Navigasi Administrator"
            className="mx-auto flex max-w-[1440px] gap-1 overflow-x-auto border-t border-[var(--border-subtle)] px-4 py-2 sm:px-6"
          >
            <button
              type="button"
              aria-current={activeTab === 'catalog' ? 'page' : undefined}
              onClick={() => setActiveTab('catalog')}
              className={`inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                activeTab === 'catalog'
                  ? 'bg-[var(--brand-700)] text-white'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <Tags className="h-4 w-4" aria-hidden="true" />
              Master Pricelist
            </button>

            <button
              type="button"
              aria-current={activeTab === 'approval' ? 'page' : undefined}
              onClick={() => setActiveTab('approval')}
              className={`inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                activeTab === 'approval'
                  ? 'bg-[var(--brand-700)] text-white'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <CheckSquare className="h-4 w-4" aria-hidden="true" />
              Approval Harga
              {pendingApprovalCount > 0 && (
                <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[11px] font-extrabold text-amber-950">
                  {pendingApprovalCount}
                </span>
              )}
            </button>

            <button
              type="button"
              aria-current={activeTab === 'hpp' ? 'page' : undefined}
              onClick={() => setActiveTab('hpp')}
              className={`inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                activeTab === 'hpp'
                  ? 'bg-[var(--brand-700)] text-white'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              Kelola HPP &amp; Import Excel
            </button>

            <button
              type="button"
              aria-current={activeTab === 'margin' ? 'page' : undefined}
              onClick={() => setActiveTab('margin')}
              className={`inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                activeTab === 'margin'
                  ? 'bg-[var(--brand-700)] text-white'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <Sliders className="h-4 w-4" aria-hidden="true" />
              Setting Margin &amp; %
            </button>

            <button
              type="button"
              aria-current={activeTab === 'team' ? 'page' : undefined}
              onClick={() => setActiveTab('team')}
              className={`inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                activeTab === 'team'
                  ? 'bg-[var(--brand-700)] text-white'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <Users className="h-4 w-4" aria-hidden="true" />
              Kelola Tim &amp; Cabang
            </button>
          </nav>
        )}
      </header>

      {/* Polite status live region untuk notifikasi non-kritis */}
      <div aria-live="polite" className="mx-auto max-w-[1440px] px-4 pt-3 sm:px-6">
        {toastMsg && (
          <div className="rounded-xl border border-emerald-200 bg-[var(--brand-50)] px-4 py-2.5 text-sm font-semibold text-[var(--brand-700)]">
            {toastMsg}
          </div>
        )}
      </div>

      <main id="main-content" tabIndex={-1} className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
        {dataError && (
          <div
            role="alert"
            className="mb-6 flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-[var(--danger-50)] p-4 text-sm text-[var(--danger-600)]"
          >
            <span className="font-medium">{dataError}</span>
            <button
              type="button"
              onClick={() => void loadWorkspaceData(profile)}
              className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-bold"
            >
              Coba Lagi
            </button>
          </div>
        )}

        {loadingData && !payload ? (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-white p-12 text-center text-sm text-[var(--ink-secondary)]">
            Mengambil data pricelist terbaru...
          </div>
        ) : payload ? (
          <>
            {(!isAdmin || activeTab === 'catalog') && (
              <PricelistCatalog
                payload={payload}
                onNotify={showToast}
                onRequestHppEdit={
                  isAdmin
                    ? (prod) => {
                        setPreselectedProduct(prod);
                        setActiveTab('hpp');
                      }
                    : undefined
                }
              />
            )}

            {isAdmin && activeTab === 'approval' && (
              <AdminApprovalQueue
                requests={requests}
                loading={loadingData}
                onRefresh={() => loadWorkspaceData(profile)}
                onDecided={async (msg) => {
                  showToast(msg);
                  await loadWorkspaceData(profile);
                }}
              />
            )}

            {isAdmin && activeTab === 'hpp' && (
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

            {isAdmin && activeTab === 'margin' && (
              <AdminMarginSettings
                payload={payload}
                onSaved={async (msg) => {
                  showToast(msg);
                  await loadWorkspaceData(profile);
                }}
              />
            )}

            {isAdmin && activeTab === 'team' && (
              <AdminTeamManager
                profiles={teamProfiles}
                branches={branches}
                currentUserId={profile.id}
                loading={loadingData}
                onRefresh={() => loadWorkspaceData(profile)}
                onUpdated={async (msg) => {
                  showToast(msg);
                  await loadWorkspaceData(profile);
                }}
              />
            )}
          </>
        ) : null}
      </main>
    </div>
  );
}

export default App;
