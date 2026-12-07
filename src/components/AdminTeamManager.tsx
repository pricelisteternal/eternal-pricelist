import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import type { Branch, Profile, UserRole } from '../types/pricing';
import {
  createBranch,
  createTeamMember,
  updateTeamMember,
} from '../services/pricelistService';

interface AdminTeamManagerProps {
  profiles: Profile[];
  branches: Branch[];
  currentUserId: string;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onUpdated: (message: string) => Promise<void>;
}

type RoleFilter = 'ALL' | UserRole;
type LoginMode = 'google' | 'password';

const ROLES: UserRole[] = ['SALES', 'CRM', 'ADMINISTRATOR'];

const ROLE_META: Record<UserRole, { label: string; hint: string; badgeClass: string }> = {
  ADMINISTRATOR: {
    label: 'Administrator',
    hint: 'Full HPP, Approval & Tim',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  CRM: {
    label: 'CRM',
    hint: 'Hanya lihat harga CRM',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
  },
  SALES: {
    label: 'Sales',
    hint: 'Hanya lihat harga Sales',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'ET';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function suggestUsername(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, '.')
    .slice(0, 28);
}

function isGoogleLinked(email: string | null): boolean {
  return Boolean(email && !email.endsWith('@eternal.internal'));
}

export function AdminTeamManager({
  profiles,
  branches,
  currentUserId,
  loading,
  onRefresh,
  onUpdated,
}: AdminTeamManagerProps) {
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('ALL');

  const [memberModalMode, setMemberModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingProfile, setEditingProfile] = useState<Profile | null>(null);
  const [branchModalOpen, setBranchModalOpen] = useState(false);

  const [loginMode, setLoginMode] = useState<LoginMode>('google');
  const [nama, setNama] = useState('');
  const [username, setUsername] = useState('');
  const [usernameTouched, setUsernameTouched] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState<UserRole>('SALES');
  const [branchId, setBranchId] = useState<string>('');
  const [editIsActive, setEditIsActive] = useState<boolean>(true);
  const [newBranchName, setNewBranchName] = useState('');

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  const memberDialogRef = useRef<HTMLDialogElement>(null);
  const branchDialogRef = useRef<HTMLDialogElement>(null);
  const memberModalOpen = memberModalMode !== null;
  const isEditMode = memberModalMode === 'edit';

  const searchInputId = useId();
  const branchInputId = useId();
  const namaId = useId();
  const usernameId = useId();
  const emailId = useId();
  const passwordId = useId();
  const userBranchId = useId();
  const tableCaptionId = useId();

  useEffect(() => {
    const el = memberDialogRef.current;
    if (!el) return;
    if (memberModalOpen && !el.open) {
      if (typeof el.showModal === 'function') el.showModal();
      else el.setAttribute('open', '');
    } else if (!memberModalOpen && el.open) {
      if (typeof el.close === 'function') el.close();
      else el.removeAttribute('open');
    }
  }, [memberModalOpen]);

  useEffect(() => {
    const el = memberDialogRef.current;
    if (!el) return;
    const onClose = () => {
      setMemberModalMode(null);
      setEditingProfile(null);
      setModalError(null);
    };
    el.addEventListener('close', onClose);
    return () => el.removeEventListener('close', onClose);
  }, []);

  useEffect(() => {
    const el = branchDialogRef.current;
    if (!el) return;
    if (branchModalOpen && !el.open) {
      if (typeof el.showModal === 'function') el.showModal();
      else el.setAttribute('open', '');
    } else if (!branchModalOpen && el.open) {
      if (typeof el.close === 'function') el.close();
      else el.removeAttribute('open');
    }
  }, [branchModalOpen]);

  useEffect(() => {
    const el = branchDialogRef.current;
    if (!el) return;
    const onClose = () => {
      setBranchModalOpen(false);
      setModalError(null);
    };
    el.addEventListener('close', onClose);
    return () => el.removeEventListener('close', onClose);
  }, []);

  const counts = useMemo(() => {
    const active = profiles.filter((p) => p.is_active).length;
    return {
      total: profiles.length,
      active,
      inactive: profiles.length - active,
      ADMINISTRATOR: profiles.filter((p) => p.role === 'ADMINISTRATOR').length,
      CRM: profiles.filter((p) => p.role === 'CRM').length,
      SALES: profiles.filter((p) => p.role === 'SALES').length,
    };
  }, [profiles]);

  const filteredProfiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return profiles.filter((p) => {
      if (roleFilter !== 'ALL' && p.role !== roleFilter) return false;
      if (!q) return true;
      const haystack = `${p.nama} ${p.username} ${p.email ?? ''} ${p.branch_name ?? ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [profiles, query, roleFilter]);

  function openCreateModal() {
    resetForm();
    setEditingProfile(null);
    setMemberModalMode('create');
  }

  function openEditModal(target: Profile) {
    setEditingProfile(target);
    setNama(target.nama);
    setUsername(target.username);
    setUsernameTouched(true);
    setEmail(isGoogleLinked(target.email) ? (target.email ?? '') : '');
    setPassword('');
    setShowPassword(false);
    setRole(target.role);
    setBranchId(target.branch_id ?? '');
    setEditIsActive(target.is_active);
    setModalError(null);
    setMemberModalMode('edit');
  }

  function resetForm() {
    setLoginMode('google');
    setNama('');
    setUsername('');
    setUsernameTouched(false);
    setEmail('');
    setPassword('');
    setShowPassword(false);
    setRole('SALES');
    setBranchId('');
    setEditIsActive(true);
    setModalError(null);
  }

  async function handleAddBranch(e: React.FormEvent) {
    e.preventDefault();
    if (!newBranchName.trim()) return;
    setBusy(true);
    setModalError(null);
    try {
      await createBranch(newBranchName);
      setNewBranchName('');
      await onUpdated('Cabang baru berhasil ditambahkan.');
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Gagal menambah cabang.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitMember(e: React.FormEvent) {
    e.preventDefault();
    if (!nama.trim() || !username.trim()) {
      setModalError('Nama lengkap dan username login wajib diisi.');
      return;
    }

    if (isEditMode && editingProfile) {
      if (email.trim() && !email.includes('@')) {
        setModalError('Format email tidak valid.');
        return;
      }
      if (password && password.length < 6) {
        setModalError('Password baru minimal 6 karakter.');
        return;
      }

      setBusy(true);
      setModalError(null);
      try {
        const hadGoogleEmail = isGoogleLinked(editingProfile.email);
        const trimmedEmail = email.trim();
        const emailPatch = trimmedEmail ? trimmedEmail : hadGoogleEmail ? '' : undefined;

        await updateTeamMember({
          user_id: editingProfile.id,
          nama: nama.trim(),
          username: username.trim(),
          email: emailPatch,
          role: editingProfile.id === currentUserId ? undefined : role,
          branch_id: branchId || null,
          is_active: editingProfile.id === currentUserId ? undefined : editIsActive,
          password: password || undefined,
        });
        const savedName = nama.trim();
        resetForm();
        setMemberModalMode(null);
        setEditingProfile(null);
        await onUpdated(`Data ${savedName} berhasil diperbarui.`);
      } catch (err) {
        setModalError(err instanceof Error ? err.message : 'Gagal menyimpan perubahan.');
      } finally {
        setBusy(false);
      }
      return;
    }

    if (loginMode === 'google' && !email.trim()) {
      setModalError('Email Google wajib diisi agar akun bisa masuk via Google.');
      return;
    }
    if (loginMode === 'password' && password.length < 6) {
      setModalError('Password minimal 6 karakter.');
      return;
    }
    if (password && password.length < 6) {
      setModalError('Password minimal 6 karakter.');
      return;
    }

    setBusy(true);
    setModalError(null);
    try {
      await createTeamMember({
        nama: nama.trim(),
        username: username.trim(),
        email: email.trim() || undefined,
        password: loginMode === 'password' ? password : password || undefined,
        role,
        branch_id: branchId || null,
      });
      const createdUsername = username.trim();
      const createdRole = role;
      resetForm();
      setMemberModalMode(null);
      await onUpdated(`Akun ${createdUsername} (${createdRole}) berhasil dibuat.`);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Gagal membuat akun baru.');
    } finally {
      setBusy(false);
    }
  }

  async function handleInlineUpdate(
    userId: string,
    patch: { role?: UserRole; branch_id?: string | null; is_active?: boolean }
  ) {
    setBusy(true);
    setErrorMsg(null);
    try {
      await updateTeamMember({ user_id: userId, ...patch });
      await onUpdated('Data akun diperbarui.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui akun.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="team-heading" className="space-y-4">
      {/* Header Aksi Ringkas */}
      <div className="apple-card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              id="team-heading"
              className="text-xl font-bold tracking-[-0.02em] text-[var(--ink-primary)]"
            >
              Kelola Tim &amp; Cabang
            </h2>
            <span className="rounded-full bg-[var(--brand-50)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--brand-700)]">
              {counts.active} Aktif
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--ink-muted)]">
            {counts.total} anggota terdaftar • {branches.length} cabang • Whitelist Login Google &amp;
            Akun Internal
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setBranchModalOpen(true);
            }}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-white px-3.5 py-1.5 text-xs font-semibold text-[var(--ink-primary)] transition hover:bg-[var(--bg-subtle)]"
          >
            <Building2 className="h-3.5 w-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
            Cabang ({branches.length})
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => void onRefresh()}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-white px-3.5 py-1.5 text-xs font-semibold text-[var(--ink-primary)] transition hover:bg-[var(--bg-subtle)]"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-[var(--ink-muted)] ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Muat Ulang
          </button>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[var(--brand-700)] px-4 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-[var(--brand-600)]"
          >
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            Tambah Anggota
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-[var(--danger-50)] p-3 text-xs font-semibold text-[var(--danger-600)]"
        >
          {errorMsg}
        </div>
      )}

      {/* Search + Filter Role Pills */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter role tim">
          {(
            [
              { id: 'ALL', label: `Semua (${counts.total})` },
              { id: 'ADMINISTRATOR', label: `Admin (${counts.ADMINISTRATOR})` },
              { id: 'CRM', label: `CRM (${counts.CRM})` },
              { id: 'SALES', label: `Sales (${counts.SALES})` },
            ] as const
          ).map((pill) => {
            const active = roleFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                aria-pressed={active}
                onClick={() => setRoleFilter(pill.id)}
                className={`min-h-8 rounded-full px-3.5 py-1 text-xs font-semibold transition ${
                  active
                    ? 'bg-[var(--ink-primary)] text-white shadow-xs'
                    : 'border border-[var(--border-subtle)] bg-white text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>

        <div role="search" className="w-full sm:w-72">
          <label htmlFor={searchInputId} className="visually-hidden">
            Cari anggota tim
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]"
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
              placeholder="Cari nama, username, atau email..."
              className="min-h-9 w-full rounded-full border border-[var(--border-subtle)] bg-white py-1.5 pr-3 pl-8 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)]"
            />
          </div>
        </div>
      </div>

      {/* Tabel Daftar Anggota Tim */}
      <div
        role="region"
        aria-labelledby={tableCaptionId}
        tabIndex={0}
        className="table-wrapper"
      >
        <table className="pricelist-table adaptive-mobile">
          <caption id={tableCaptionId} className="visually-hidden">
            Daftar akun tim internal dan hak aksesnya
          </caption>
          <thead>
            <tr>
              <th scope="col">Anggota</th>
              <th scope="col">Role Akses</th>
              <th scope="col">Cabang</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {filteredProfiles.length === 0 ? (
              <tr>
                <td colSpan={4} className="py-10 text-center text-xs text-[var(--ink-muted)]">
                  Tidak ada anggota yang cocok dengan pencarian atau filter ini.
                </td>
              </tr>
            ) : (
              filteredProfiles.map((p) => {
                const isSelf = p.id === currentUserId;
                const googleLinked = isGoogleLinked(p.email);
                const roleBadge = ROLE_META[p.role];
                return (
                  <tr key={p.id}>
                    <th scope="row">
                      <button
                        type="button"
                        onClick={() => openEditModal(p)}
                        title="Klik untuk ubah nama, username, email Google, atau password"
                        className="group flex w-full items-center gap-3 rounded-xl text-left transition hover:opacity-90"
                      >
                        <div
                          aria-hidden="true"
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${roleBadge.badgeClass}`}
                        >
                          {getInitials(p.nama)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-sm font-bold text-[var(--ink-primary)]">
                            <span className="truncate group-hover:text-[var(--brand-700)] group-hover:underline">
                              {p.nama}
                            </span>
                            {isSelf && (
                              <span className="rounded-full bg-[var(--brand-50)] px-2 py-0.5 text-[10px] font-bold text-[var(--brand-700)]">
                                Anda
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] font-normal text-[var(--ink-muted)]">
                            <span className="font-mono-code">@{p.username}</span>
                            {p.email && (
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  googleLinked
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-[var(--bg-subtle)] text-[var(--ink-muted)]'
                                }`}
                              >
                                {googleLinked ? 'Google: ' : ''}
                                {p.email}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    </th>
                    <td data-label="Role Akses">
                      <select
                        aria-label={`Ubah role ${p.nama}`}
                        value={p.role}
                        disabled={busy || isSelf}
                        onChange={(e) =>
                          void handleInlineUpdate(p.id, { role: e.target.value as UserRole })
                        }
                        className="min-h-9 rounded-xl border border-[var(--border-strong)] bg-white px-2.5 py-1 text-xs font-bold text-[var(--ink-primary)] disabled:opacity-60"
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td data-label="Cabang">
                      <select
                        aria-label={`Ubah cabang ${p.nama}`}
                        value={p.branch_id ?? ''}
                        disabled={busy}
                        onChange={(e) =>
                          void handleInlineUpdate(p.id, { branch_id: e.target.value || null })
                        }
                        className="min-h-9 rounded-xl border border-[var(--border-strong)] bg-white px-2.5 py-1 text-xs text-[var(--ink-primary)]"
                      >
                        <option value="">— Umum —</option>
                        {branches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td data-label="Status">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                          p.is_active
                            ? 'bg-[var(--brand-50)] text-[var(--brand-700)]'
                            : 'bg-[var(--danger-50)] text-[var(--danger-600)]'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 rounded-full ${
                            p.is_active ? 'bg-[var(--brand-600)]' : 'bg-[var(--danger-600)]'
                          }`}
                        />
                        {p.is_active ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Modal Tambah / Edit Anggota (Ringkas, Segmented, Bebas Glitch) */}
      <dialog
        ref={memberDialogRef}
        aria-labelledby="member-modal-title"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClick={(e) => {
          if (e.target === memberDialogRef.current && !busy) {
            setMemberModalMode(null);
            setEditingProfile(null);
          }
        }}
      >
        <form onSubmit={handleSubmitMember} className="p-6 space-y-5">
          <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--brand-50)] text-[var(--brand-700)]">
                {isEditMode ? (
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                )}
              </div>
              <div>
                <h3 id="member-modal-title" className="text-base font-bold text-[var(--ink-primary)]">
                  {isEditMode ? 'Edit Data Anggota' : 'Tambah Anggota Baru'}
                </h3>
                <p className="text-xs text-[var(--ink-muted)]">
                  {isEditMode
                    ? 'Ubah nama, username, email Google whitelist, atau reset password.'
                    : 'Pilih metode masuk dan role akses tim internal.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="Tutup form anggota"
              disabled={busy}
              onClick={() => {
                setMemberModalMode(null);
                setEditingProfile(null);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {modalError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-[var(--danger-50)] p-3 text-xs font-semibold text-[var(--danger-600)]"
            >
              {modalError}
            </div>
          )}

          {/* Switch Metode Login hanya saat Tambah Baru */}
          {!isEditMode && (
            <div>
              <p className="mb-1.5 text-xs font-semibold text-[var(--ink-primary)]">
                Metode Masuk
              </p>
              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--bg-subtle)] p-1">
                <button
                  type="button"
                  aria-pressed={loginMode === 'google'}
                  onClick={() => {
                    setLoginMode('google');
                    setModalError(null);
                  }}
                  className={`flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    loginMode === 'google'
                      ? 'bg-white text-[var(--ink-primary)] shadow-xs'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                  Login Google
                </button>
                <button
                  type="button"
                  aria-pressed={loginMode === 'password'}
                  onClick={() => {
                    setLoginMode('password');
                    setModalError(null);
                  }}
                  className={`flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    loginMode === 'password'
                      ? 'bg-white text-[var(--ink-primary)] shadow-xs'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  Username &amp; Password
                </button>
              </div>
            </div>
          )}

          {/* Identitas */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={namaId} className="mb-1 block text-xs font-semibold">
                Nama Lengkap <span aria-hidden="true">*</span>
              </label>
              <input
                id={namaId}
                type="text"
                required
                value={nama}
                onChange={(e) => {
                  const val = e.target.value;
                  setNama(val);
                  if (!isEditMode && !usernameTouched) {
                    setUsername(suggestUsername(val));
                  }
                }}
                placeholder="Budi Santoso"
                className="min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] px-3 py-2 text-sm focus:bg-white"
              />
            </div>

            <div>
              <label htmlFor={usernameId} className="mb-1 block text-xs font-semibold">
                Username Login <span aria-hidden="true">*</span>
              </label>
              <input
                id={usernameId}
                type="text"
                required
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={username}
                onChange={(e) => {
                  setUsernameTouched(true);
                  setUsername(e.target.value);
                }}
                placeholder="budi.santoso"
                className="min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] px-3 py-2 text-sm focus:bg-white"
              />
            </div>
          </div>

          {/* Kredensial */}
          {isEditMode ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor={emailId} className="mb-1 block text-xs font-semibold">
                  Email Google / Whitelist
                </label>
                <input
                  id={emailId}
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nama@gmail.com (untuk Login Google)"
                  className="min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] px-3 py-2 text-sm focus:bg-white"
                />
              </div>

              <div>
                <label htmlFor={passwordId} className="mb-1 block text-xs font-semibold">
                  Password Baru (Opsional)
                </label>
                <div className="relative">
                  <input
                    id={passwordId}
                    type={showPassword ? 'text' : 'password'}
                    minLength={6}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Kosongkan jika tidak ganti"
                    className="min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] py-2 pr-10 pl-3 text-sm focus:bg-white"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Sembunyikan password' : 'Lihat password'}
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute top-1/2 right-2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                  >
                    {showPassword ? (
                      <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          ) : loginMode === 'google' ? (
            <div>
              <label htmlFor={emailId} className="mb-1 block text-xs font-semibold">
                Email Google (Whitelist) <span aria-hidden="true">*</span>
              </label>
              <input
                id={emailId}
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="budi.eternal@gmail.com"
                className="min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] px-3 py-2 text-sm focus:bg-white"
              />
              <p className="mt-1 text-[11px] text-[var(--ink-muted)]">
                Anggota langsung masuk lewat tombol <strong>Masuk dengan Google</strong> tanpa password.
              </p>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor={passwordId} className="mb-1 block text-xs font-semibold">
                  Password Awal <span aria-hidden="true">*</span>
                </label>
                <div className="relative">
                  <input
                    id={passwordId}
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimal 6 karakter"
                    className="min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] py-2 pr-10 pl-3 text-sm focus:bg-white"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Sembunyikan password' : 'Lihat password'}
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute top-1/2 right-2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                  >
                    {showPassword ? (
                      <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor={emailId} className="mb-1 block text-xs font-semibold">
                  Email (Opsional)
                </label>
                <input
                  id={emailId}
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Opsional untuk Google"
                  className="min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] px-3 py-2 text-sm focus:bg-white"
                />
              </div>
            </div>
          )}

          {/* Pilih Role Akses (Segmented Cards) */}
          <div>
            <p className="mb-1.5 flex items-center gap-1 text-xs font-semibold text-[var(--ink-primary)]">
              <ShieldCheck className="h-3.5 w-3.5 text-[var(--brand-700)]" aria-hidden="true" />
              Role Akses <span aria-hidden="true">*</span>
            </p>
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Pilih role akses">
              {ROLES.map((r) => {
                const selected = role === r;
                const lockedSelf = isEditMode && editingProfile?.id === currentUserId;
                const meta = ROLE_META[r];
                return (
                  <button
                    key={r}
                    type="button"
                    role="radio"
                    disabled={lockedSelf}
                    aria-checked={selected}
                    onClick={() => setRole(r)}
                    className={`rounded-xl border p-2.5 text-left transition disabled:opacity-60 ${
                      selected
                        ? 'border-[var(--brand-600)] bg-[var(--brand-50)]/70 ring-1 ring-[var(--brand-600)]'
                        : 'border-[var(--border-subtle)] bg-white hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <p className="text-xs font-bold text-[var(--ink-primary)]">{meta.label}</p>
                    <p className="mt-0.5 text-[10px] leading-tight text-[var(--ink-muted)]">
                      {meta.hint}
                    </p>
                  </button>
                );
              })}
            </div>
            {isEditMode && editingProfile?.id === currentUserId && (
              <p className="mt-1 text-[11px] text-[var(--ink-muted)]">
                Role akun Anda sendiri terkunci sebagai Administrator.
              </p>
            )}
          </div>

          {/* Cabang & Status Akun */}
          <div className={isEditMode ? 'grid gap-3 sm:grid-cols-2' : ''}>
            <div>
              <label htmlFor={userBranchId} className="mb-1 block text-xs font-semibold">
                Cabang (Opsional)
              </label>
              <select
                id={userBranchId}
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-white px-3 py-2 text-sm"
              >
                <option value="">— Tanpa Cabang / Umum —</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            {isEditMode && (
              <div>
                <p className="mb-1 text-xs font-semibold text-[var(--ink-primary)]">Status Akun</p>
                <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--bg-subtle)] p-1">
                  <button
                    type="button"
                    disabled={editingProfile?.id === currentUserId}
                    aria-pressed={editIsActive}
                    onClick={() => setEditIsActive(true)}
                    className={`min-h-8 rounded-lg px-2 py-1 text-xs font-semibold transition disabled:opacity-60 ${
                      editIsActive
                        ? 'bg-white text-[var(--brand-700)] shadow-xs'
                        : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    Aktif
                  </button>
                  <button
                    type="button"
                    disabled={editingProfile?.id === currentUserId}
                    aria-pressed={!editIsActive}
                    onClick={() => setEditIsActive(false)}
                    className={`min-h-8 rounded-lg px-2 py-1 text-xs font-semibold transition disabled:opacity-60 ${
                      !editIsActive
                        ? 'bg-white text-[var(--danger-600)] shadow-xs'
                        : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    Nonaktif
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-4">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setMemberModalMode(null);
                setEditingProfile(null);
              }}
              className="min-h-10 rounded-xl border border-[var(--border-strong)] bg-white px-4 py-2 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-10 rounded-xl bg-[var(--brand-700)] px-5 py-2 text-xs font-bold text-white transition hover:bg-[var(--brand-600)] disabled:opacity-50"
            >
              {busy
                ? 'Menyimpan...'
                : isEditMode
                  ? 'Simpan Perubahan'
                  : 'Buat Akun Anggota'}
            </button>
          </div>
        </form>
      </dialog>

      {/* Modal Kelola Cabang */}
      <dialog
        ref={branchDialogRef}
        aria-labelledby="branch-modal-title"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClick={(e) => {
          if (e.target === branchDialogRef.current && !busy) setBranchModalOpen(false);
        }}
      >
        <div className="p-6 space-y-4">
          <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--brand-700)]">
                <Building2 className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h3 id="branch-modal-title" className="text-base font-bold text-[var(--ink-primary)]">
                  Kelola Daftar Cabang
                </h3>
                <p className="text-xs text-[var(--ink-muted)]">
                  Cabang bersifat opsional untuk pengelompokan tim.
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="Tutup kelola cabang"
              disabled={busy}
              onClick={() => setBranchModalOpen(false)}
              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {modalError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-[var(--danger-50)] p-3 text-xs font-semibold text-[var(--danger-600)]"
            >
              {modalError}
            </div>
          )}

          <form onSubmit={handleAddBranch} className="flex gap-2">
            <label htmlFor={branchInputId} className="visually-hidden">
              Nama Cabang Baru
            </label>
            <input
              id={branchInputId}
              type="text"
              value={newBranchName}
              onChange={(e) => setNewBranchName(e.target.value)}
              placeholder="Contoh: BANDUNG"
              className="min-h-10 flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-page)] px-3 py-2 text-sm focus:bg-white"
            />
            <button
              type="submit"
              disabled={busy || !newBranchName.trim()}
              className="inline-flex min-h-10 items-center gap-1 rounded-xl bg-[var(--brand-700)] px-4 py-2 text-xs font-bold text-white hover:bg-[var(--brand-600)] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Tambah
            </button>
          </form>

          <ul className="flex flex-wrap gap-2 pt-1">
            {branches.length === 0 ? (
              <li className="text-xs text-[var(--ink-muted)]">Belum ada cabang terdaftar.</li>
            ) : (
              branches.map((b) => (
                <li
                  key={b.id}
                  className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-1.5 text-xs font-semibold text-[var(--ink-primary)]"
                >
                  {b.name}
                </li>
              ))
            )}
          </ul>
        </div>
      </dialog>
    </section>
  );
}
