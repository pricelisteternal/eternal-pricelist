import { useId, useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck, User } from 'lucide-react';
import { isSupabaseConfigured } from '../lib/supabase';
import type { Profile } from '../types/pricing';
import { signInWithIdentifier } from '../services/pricelistService';

interface LoginViewProps {
  onSuccess: (profile: Profile) => void;
}

export function LoginView({ onSuccess }: LoginViewProps) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const usernameId = useId();
  const passwordId = useId();
  const errorId = useId();

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!identifier.trim() || !password) {
      setErrorMsg('Username dan password wajib diisi.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const profile = await signInWithIdentifier(identifier, password);
      onSuccess(profile);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal masuk ke sistem.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 shadow-sm">
        <div className="mb-8 border-b border-[var(--border-subtle)] pb-5">
          <div className="flex items-center gap-2.5 text-[var(--brand-700)]">
            <ShieldCheck className="h-6 w-6" aria-hidden="true" />
            <span className="text-xs font-bold tracking-wider uppercase">Portal Internal Eternal</span>
          </div>
          <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-[var(--ink-primary)]">
            Sistem Pricelist &amp; HPP
          </h1>
          <p className="mt-1 text-sm text-[var(--ink-secondary)]">
            Masuk menggunakan akun yang diberikan Administrator.
          </p>
        </div>

        {!isSupabaseConfigured && (
          <div className="mb-5 rounded-xl border border-amber-300 bg-[var(--warn-50)] p-3.5 text-xs text-amber-950">
            <p className="font-bold">Mode Preview Lokal Aktif</p>
            <p className="mt-1">
              Supabase belum terhubung. Anda dapat menguji seluruh role dengan username:{' '}
              <code className="font-mono-code font-semibold">admin</code>,{' '}
              <code className="font-mono-code font-semibold">crm</code>, atau{' '}
              <code className="font-mono-code font-semibold">sales</code> (password bebas).
            </p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
          <div>
            <label
              htmlFor={usernameId}
              className="mb-1.5 block text-sm font-semibold text-[var(--ink-primary)]"
            >
              Username atau Email
            </label>
            <div className="relative">
              <User
                className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
                aria-hidden="true"
              />
              <input
                id={usernameId}
                name="username"
                type="text"
                value={identifier}
                onChange={(e) => {
                  setIdentifier(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                autoComplete="username"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="next"
                required
                placeholder="Contoh: fauzan"
                aria-invalid={Boolean(errorMsg)}
                aria-describedby={errorMsg ? errorId : undefined}
                className="min-h-12 w-full rounded-xl border border-[var(--border-strong)] bg-white py-2.5 pr-4 pl-10 text-[var(--ink-primary)] transition placeholder:text-[var(--ink-muted)] hover:border-[var(--brand-600)]"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor={passwordId}
              className="mb-1.5 block text-sm font-semibold text-[var(--ink-primary)]"
            >
              Password
            </label>
            <div className="relative">
              <Lock
                className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
                aria-hidden="true"
              />
              <input
                id={passwordId}
                name="password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                autoComplete="current-password"
                enterKeyHint="done"
                required
                placeholder="Masukkan password"
                aria-invalid={Boolean(errorMsg)}
                aria-describedby={errorMsg ? errorId : undefined}
                className="min-h-12 w-full rounded-xl border border-[var(--border-strong)] bg-white py-2.5 pr-12 pl-10 text-[var(--ink-primary)] transition placeholder:text-[var(--ink-muted)] hover:border-[var(--brand-600)]"
              />
              <button
                type="button"
                aria-pressed={showPassword}
                aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute top-1/2 right-2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div
              id={errorId}
              role="alert"
              className="rounded-xl border border-red-200 bg-[var(--danger-50)] px-3.5 py-2.5 text-sm font-medium text-[var(--danger-600)]"
            >
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="min-h-12 w-full rounded-xl bg-[var(--brand-700)] px-4 py-3 text-sm font-bold text-white transition hover:bg-[var(--brand-600)] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? 'Memverifikasi...' : 'Masuk ke Pricelist'}
          </button>
        </form>
      </div>
    </main>
  );
}
