import { useEffect, useId, useState } from 'react';
import { Eye, EyeOff, Lock, User } from 'lucide-react';
import { isSupabaseConfigured } from '../lib/supabase';
import type { Profile } from '../types/pricing';
import { signInWithGoogle, signInWithIdentifier } from '../services/pricelistService';

interface LoginViewProps {
  initialError?: string | null;
  onSuccess: (profile: Profile) => void;
}

export function LoginView({ initialError = null, onSuccess }: LoginViewProps) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialError);

  const usernameId = useId();
  const passwordId = useId();
  const errorId = useId();

  useEffect(() => {
    if (initialError) setErrorMsg(initialError);
  }, [initialError]);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!identifier.trim() || !password) {
      setErrorMsg('Username atau email dan password wajib diisi.');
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

  async function handleGoogleLogin() {
    setGoogleBusy(true);
    setErrorMsg(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuka login Google.');
      setGoogleBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-12">
      <div className="apple-card w-full max-w-[400px] p-8 sm:p-9">
        <div className="mb-7 text-center">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--brand-700)] text-sm font-bold tracking-tight text-white">
            ET
          </div>
          <p className="text-[11px] font-semibold tracking-widest text-[var(--ink-muted)] uppercase">
            Eternal Internal
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-[-0.025em] text-[var(--ink-primary)]">
            Pricelist &amp; HPP
          </h1>
          <p className="mt-1.5 text-sm text-[var(--ink-muted)]">
            Masuk dengan akun internal yang terdaftar
          </p>
        </div>

        {!isSupabaseConfigured && (
          <div className="mb-5 rounded-xl border border-amber-200 bg-[var(--warn-50)] p-3 text-xs text-amber-950">
            <p className="font-semibold">Mode Preview Lokal</p>
            <p className="mt-0.5 text-[11px]">
              Gunakan username <code className="font-mono-code font-semibold">admin</code>,{' '}
              <code className="font-mono-code font-semibold">crm</code>, atau{' '}
              <code className="font-mono-code font-semibold">sales</code>.
            </p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <label
              htmlFor={usernameId}
              className="mb-1.5 block text-xs font-semibold text-[var(--ink-secondary)]"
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
                placeholder="Masukkan username atau email"
                aria-invalid={Boolean(errorMsg)}
                aria-describedby={errorMsg ? errorId : undefined}
                className="min-h-11 w-full rounded-xl border border-[var(--border-strong)] bg-white py-2.5 pr-4 pl-10 text-sm text-[var(--ink-primary)] transition placeholder:text-[var(--ink-muted)] hover:border-black/30"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor={passwordId}
              className="mb-1.5 block text-xs font-semibold text-[var(--ink-secondary)]"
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
                className="min-h-11 w-full rounded-xl border border-[var(--border-strong)] bg-white py-2.5 pr-11 pl-10 text-sm text-[var(--ink-primary)] transition placeholder:text-[var(--ink-muted)] hover:border-black/30"
              />
              <button
                type="button"
                aria-pressed={showPassword}
                aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute top-1/2 right-1.5 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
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
              className="rounded-xl border border-red-200 bg-[var(--danger-50)] px-3.5 py-2.5 text-xs font-medium text-[var(--danger-600)]"
            >
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || googleBusy}
            className="min-h-11 w-full rounded-xl bg-[var(--brand-700)] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--brand-600)] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? 'Memverifikasi...' : 'Masuk'}
          </button>
        </form>

        <div className="my-5 flex items-center gap-3">
          <span className="h-px flex-1 bg-[var(--border-subtle)]" />
          <span className="text-[11px] font-medium text-[var(--ink-muted)]">atau</span>
          <span className="h-px flex-1 bg-[var(--border-subtle)]" />
        </div>

        <button
          type="button"
          disabled={submitting || googleBusy}
          onClick={() => void handleGoogleLogin()}
          className="flex min-h-11 w-full items-center justify-center gap-2.5 rounded-xl border border-[var(--border-strong)] bg-white px-4 py-2.5 text-sm font-semibold text-[var(--ink-primary)] transition hover:bg-[var(--bg-subtle)] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4">
            <path
              fill="#4285F4"
              d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
            />
            <path
              fill="#FBBC05"
              d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
            />
            <path
              fill="#EA4335"
              d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
            />
          </svg>
          {googleBusy ? 'Mengarahkan ke Google...' : 'Masuk dengan Google'}
        </button>

        <p className="mt-4 text-center text-[11px] leading-relaxed text-[var(--ink-muted)]">
          Hanya email Google yang telah didaftarkan oleh Administrator yang dapat mengakses sistem.
        </p>
      </div>
    </main>
  );
}
