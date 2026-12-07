import { useId, useState } from 'react';
import { Building2, RefreshCw, UserPlus } from 'lucide-react';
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

const ROLES: UserRole[] = ['ADMINISTRATOR', 'CRM', 'SALES'];

export function AdminTeamManager({
  profiles,
  branches,
  currentUserId,
  loading,
  onRefresh,
  onUpdated,
}: AdminTeamManagerProps) {
  const [newBranchName, setNewBranchName] = useState('');
  const [nama, setNama] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('SALES');
  const [branchId, setBranchId] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const branchInputId = useId();
  const namaId = useId();
  const usernameId = useId();
  const emailId = useId();
  const passwordId = useId();
  const roleId = useId();
  const userBranchId = useId();
  const tableCaptionId = useId();

  async function handleAddBranch(e: React.FormEvent) {
    e.preventDefault();
    if (!newBranchName.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await createBranch(newBranchName);
      setNewBranchName('');
      await onUpdated('Cabang baru berhasil ditambahkan.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambah cabang.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    if (!nama.trim() || !username.trim()) {
      setErrorMsg('Nama dan username wajib diisi.');
      return;
    }
    if (!email.trim() && password.length < 6) {
      setErrorMsg('Password minimal 6 karakter wajib diisi jika email Google tidak diisi.');
      return;
    }
    if (password && password.length < 6) {
      setErrorMsg('Password minimal 6 karakter.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    try {
      await createTeamMember({
        nama: nama.trim(),
        username: username.trim(),
        email: email.trim() || undefined,
        password: password || undefined,
        role,
        branch_id: branchId || null,
      });
      setNama('');
      setUsername('');
      setEmail('');
      setPassword('');
      setRole('SALES');
      setBranchId('');
      await onUpdated(`Akun ${username} (${role}) berhasil dibuat.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat akun baru.');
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
    <section aria-labelledby="team-heading" className="space-y-5">
      <div className="apple-card flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="team-heading" className="text-xl font-bold tracking-[-0.02em] text-[var(--ink-primary)]">
            Kelola Tim &amp; Cabang
          </h2>
          <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
            Tambahkan anggota dan whitelist email Google (Administrator, CRM, atau Sales). Cabang
            bersifat opsional.
          </p>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void onRefresh()}
          className="inline-flex min-h-9 items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-white px-3.5 py-1.5 text-xs font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
        >
          <RefreshCw className={`h-3.5 w-3.5 text-[var(--ink-muted)] ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Muat Ulang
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

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Form Tambah User Baru */}
        <form
          onSubmit={handleCreateUser}
          className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-white p-5 lg:col-span-2"
        >
          <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] pb-3">
            <UserPlus className="h-4 w-4 text-[var(--brand-700)]" aria-hidden="true" />
            <h3 className="text-sm font-bold text-[var(--ink-primary)]">Tambah Anggota Baru</h3>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor={namaId} className="mb-1 block text-xs font-semibold">
                Nama Lengkap <span aria-hidden="true">*</span>
              </label>
              <input
                id={namaId}
                type="text"
                required
                value={nama}
                onChange={(e) => setNama(e.target.value)}
                placeholder="Contoh: Budi Santoso"
                className="min-h-11 w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-sm"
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
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Contoh: budi.sales"
                className="min-h-11 w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor={emailId} className="mb-1 block text-xs font-semibold">
                Email Google / Whitelist (Opsional)
              </label>
              <input
                id={emailId}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nama@gmail.com (untuk Login Google)"
                className="min-h-11 w-full rounded-xl border border-[var(--border-strong)] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor={passwordId} className="mb-1 block text-xs font-semibold">
                Password Awal (Opsional jika pakai Google)
              </label>
              <input
                id={passwordId}
                type="password"
                minLength={6}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Kosongkan jika login via Google"
                className="min-h-11 w-full rounded-xl border border-[var(--border-strong)] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor={roleId} className="mb-1 block text-xs font-semibold">
                Kategori / Role Akses <span aria-hidden="true">*</span>
              </label>
              <select
                id={roleId}
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className="min-h-11 w-full rounded-lg border border-[var(--border-strong)] bg-white px-3 py-2 text-sm font-semibold"
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor={userBranchId} className="mb-1 block text-xs font-semibold">
                Cabang (Opsional)
              </label>
              <select
                id={userBranchId}
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-[var(--border-strong)] bg-white px-3 py-2 text-sm"
              >
                <option value="">— Tanpa Cabang / Umum —</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="min-h-11 rounded-lg bg-[var(--brand-700)] px-5 py-2 text-xs font-bold text-white hover:bg-[var(--brand-600)] disabled:opacity-50"
            >
              {busy ? 'Menyimpan...' : 'Buat Akun Anggota'}
            </button>
          </div>
        </form>

        {/* Kelola Daftar Cabang Dinamis */}
        <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-white p-5">
          <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] pb-3">
            <Building2 className="h-4 w-4 text-[var(--brand-700)]" aria-hidden="true" />
            <h3 className="text-sm font-bold text-[var(--ink-primary)]">Daftar Cabang (Opsional)</h3>
          </div>

          <form onSubmit={handleAddBranch} className="flex gap-2">
            <label htmlFor={branchInputId} className="visually-hidden">
              Nama Cabang Baru
            </label>
            <input
              id={branchInputId}
              type="text"
              value={newBranchName}
              onChange={(e) => setNewBranchName(e.target.value)}
              placeholder="Contoh: SURABAYA"
              className="min-h-11 flex-1 rounded-lg border border-[var(--border-strong)] px-3 py-2 text-sm"
            />
            <button
              type="submit"
              disabled={busy || !newBranchName.trim()}
              className="min-h-11 rounded-lg bg-[var(--brand-700)] px-3.5 py-2 text-xs font-bold text-white hover:bg-[var(--brand-600)] disabled:opacity-50"
            >
              Tambah
            </button>
          </form>

          <ul className="flex flex-wrap gap-2">
            {branches.map((b) => (
              <li
                key={b.id}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--ink-primary)]"
              >
                {b.name}
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* Tabel Daftar Anggota Tim */}
      <div
        tabIndex={0}
        role="region"
        aria-labelledby={tableCaptionId}
        className="table-wrapper shadow-xs"
      >
        <table className="pricelist-table adaptive-mobile">
          <caption id={tableCaptionId} className="visually-hidden">
            Daftar akun tim internal dan hak aksesnya
          </caption>
          <thead>
            <tr>
              <th scope="col">Nama &amp; Username</th>
              <th scope="col">Role Akses</th>
              <th scope="col">Cabang</th>
              <th scope="col">Status</th>
              <th scope="col" className="text-center">
                Aksi
              </th>
            </tr>
          </thead>
          <tbody>
            {profiles.map((p) => {
              const isSelf = p.id === currentUserId;
              return (
                <tr key={p.id}>
                  <th scope="row">
                    <div className="text-sm font-bold text-[var(--ink-primary)]">
                      {p.nama}
                      {isSelf && (
                        <span className="ml-2 rounded bg-[var(--brand-50)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--brand-700)]">
                          Anda
                        </span>
                      )}
                    </div>
                    <div className="font-mono-code text-xs text-[var(--ink-muted)]">
                      @{p.username} {p.email ? `• ${p.email}` : ''}
                    </div>
                  </th>
                  <td data-label="Role Akses">
                    <select
                      aria-label={`Ubah role ${p.nama}`}
                      value={p.role}
                      disabled={busy || isSelf}
                      onChange={(e) =>
                        void handleInlineUpdate(p.id, { role: e.target.value as UserRole })
                      }
                      className="min-h-9 rounded-lg border border-[var(--border-strong)] bg-white px-2.5 py-1 text-xs font-bold"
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
                      className="min-h-9 rounded-lg border border-[var(--border-strong)] bg-white px-2.5 py-1 text-xs"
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
                      className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${
                        p.is_active
                          ? 'bg-[var(--brand-50)] text-[var(--brand-700)]'
                          : 'bg-[var(--danger-50)] text-[var(--danger-600)]'
                      }`}
                    >
                      {p.is_active ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </td>
                  <td data-label="Aksi">
                    <button
                      type="button"
                      disabled={busy || isSelf}
                      onClick={() => void handleInlineUpdate(p.id, { is_active: !p.is_active })}
                      className="min-h-9 rounded-lg border border-[var(--border-strong)] bg-white px-3 py-1 text-xs font-semibold hover:bg-[var(--bg-subtle)] disabled:opacity-40"
                    >
                      {p.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
