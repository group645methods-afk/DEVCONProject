import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AlertCircle, ArrowLeft, CheckCircle2, Eye, EyeOff, Lock, Mail, User } from 'lucide-react';
import { authService } from '@/services/auth';
import { initialAuthUrlError } from '@/services/supabase';
import { useAuth } from '@/store/AuthStore';
import { BrandDots, LOGO_SRC } from '@/components/layout/Logo';
import { cn, isValidEmail } from '@/utils';

const MIN_PASSWORD_LENGTH = 8;

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Please try again.');

export default function LoginPage() {
  const [showForgot, setShowForgot] = useState(false);

  return (
    <div className="flex min-h-screen bg-white">
      <BrandPanel />
      <main className="flex flex-1 items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-md">
          {/* Mobile logo (brand panel is hidden on small screens) */}
          <div className="mb-10 flex items-center gap-3 lg:hidden">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white ring-1 ring-gray-200">
              <img src={LOGO_SRC} alt="DEVCON logo" className="h-9 w-9 object-contain" />
            </span>
            <div>
              <p className="font-semibold text-gray-900">DEVCON Kids</p>
              <p className="flex items-center gap-1.5 text-xs text-gray-500">
                LeadCode Admin <BrandDots />
              </p>
            </div>
          </div>

          {showForgot ? (
            <ForgotPasswordForm onBack={() => setShowForgot(false)} />
          ) : (
            <AuthForm onForgot={() => setShowForgot(true)} />
          )}
        </div>
      </main>
    </div>
  );
}

// ---- Left brand panel ---------------------------------------------------------

function BrandPanel() {
  return (
    <aside className="relative hidden w-[46%] max-w-2xl overflow-hidden bg-zinc-900 lg:flex lg:flex-col lg:justify-between">
      {/* Decorative brand shapes */}
      <div className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-purple-600/30 blur-3xl" aria-hidden />
      <div className="pointer-events-none absolute -bottom-28 right-0 h-80 w-80 rounded-full bg-orange-500/20 blur-3xl" aria-hidden />
      <div className="pointer-events-none absolute bottom-1/3 -right-16 h-56 w-56 rounded-full bg-lime-500/15 blur-3xl" aria-hidden />
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{ backgroundImage: 'radial-gradient(circle, #fff 1px, transparent 1px)', backgroundSize: '22px 22px' }}
        aria-hidden
      />

      <div className="relative p-10 xl:p-14">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-white shadow-lg shadow-black/20">
            <img src={LOGO_SRC} alt="DEVCON logo" className="h-10 w-10 object-contain" />
          </span>
          <div>
            <p className="text-lg font-semibold text-white">DEVCON Kids</p>
            <p className="text-sm text-zinc-400">LeadCode Admin</p>
          </div>
        </div>
      </div>

      <div className="relative px-10 pb-6 xl:px-14">
        <BrandDots size="md" className="mb-6 gap-2" />
        <h1 className="text-4xl font-semibold leading-tight tracking-tight text-white xl:text-5xl">
          Lead the next generation of{' '}
          <span className="bg-gradient-to-r from-orange-400 via-purple-400 to-lime-400 bg-clip-text text-transparent">young coders.</span>
        </h1>
        <p className="mt-5 max-w-md text-base leading-relaxed text-zinc-400">
          One place to manage chapters, people, camps and lessons across the DEVCON Kids community.
        </p>

        <ul className="mt-10 space-y-3">
          <Feature color="bg-orange-500">Chapters and rosters</Feature>
          <Feature color="bg-purple-500">Camps and event readiness</Feature>
          <Feature color="bg-lime-500">Lesson review and approvals</Feature>
        </ul>
      </div>

      <p className="relative px-10 pb-10 text-xs text-zinc-500 xl:px-14">© {new Date().getFullYear()} DEVCON Kids</p>
    </aside>
  );
}

function Feature({ color, children }: { color: string; children: ReactNode }) {
  return (
    <li className="flex items-center gap-3 text-sm text-zinc-300">
      <span className="flex h-6 w-6 items-center justify-center rounded-md bg-white/5 ring-1 ring-white/10">
        <span className={cn('h-2 w-2 rounded-full', color)} />
      </span>
      {children}
    </li>
  );
}

// ---- Shared form pieces -------------------------------------------------------

const inputClass =
  'block h-12 w-full rounded-xl border border-gray-300 bg-white pl-11 pr-4 text-sm text-gray-900 placeholder:text-gray-400 shadow-sm transition ' +
  'focus:border-purple-500 focus:outline-none focus:ring-4 focus:ring-purple-500/15';

const invalidClass = 'border-red-400 focus:border-red-500 focus:ring-red-500/15';

function Field({ id, label, icon: Icon, error, trailing, children }: { id: string; label: ReactNode; icon: typeof Mail; error?: string; trailing?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <label htmlFor={id} className="text-sm font-medium text-gray-700">
          {label}
        </label>
        {trailing}
      </div>
      <div className="relative">
        <Icon className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-gray-400" aria-hidden />
        {children}
      </div>
      {error && <p className="mt-1.5 text-xs text-red-600">{error}</p>}
    </div>
  );
}

function Alert({ tone, children }: { tone: 'error' | 'success'; children: ReactNode }) {
  const Icon = tone === 'error' ? AlertCircle : CheckCircle2;
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm',
        tone === 'error' ? 'border-red-200 bg-red-50 text-red-700' : 'border-lime-300 bg-lime-50 text-lime-800',
      )}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

function PrimaryButton({ loading, children }: { loading: boolean; children: ReactNode }) {
  return (
    <button
      type="submit"
      disabled={loading}
      className={cn(
        'mx-auto flex w-full max-w-xs items-center justify-center rounded-lg bg-purple-600 px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors',
        'hover:bg-purple-700 focus:outline-none focus-visible:ring-4 focus-visible:ring-purple-500/30 disabled:cursor-not-allowed disabled:bg-purple-400',
      )}
    >
      {loading ? (
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-label="Loading" />
      ) : (
        children
      )}
    </button>
  );
}

/** Password input with show/hide button. Render inside a <Field>. */
function PasswordInput({
  id,
  value,
  onChange,
  invalid,
  autoComplete,
  placeholder = 'Enter password...',
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  invalid?: boolean;
  autoComplete: 'current-password' | 'new-password';
  placeholder?: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <>
      <input
        id={id}
        type={visible ? 'text' : 'password'}
        autoComplete={autoComplete}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-invalid={invalid || undefined}
        className={cn(inputClass, 'pr-12', invalid && invalidClass)}
      />
      <button
        type="button"
        onClick={() => setVisible((s) => !s)}
        className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
        aria-label={visible ? 'Hide password' : 'Show password'}
      >
        {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </>
  );
}

/**
 * Smoothly expands/collapses register-only fields (animated grid-rows height + fade).
 * Collapsed content is made `inert` so it can't be focused or submitted by keyboard.
 */
function Collapse({ open, position, children }: { open: boolean; position: 'above' | 'below'; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.toggleAttribute('inert', !open);
  }, [open]);

  return (
    <div
      ref={ref}
      aria-hidden={!open}
      className={cn(
        'grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none',
        open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
      )}
    >
      {/* -mx-1/px-1 and the 4px vertical pad keep focus rings from being clipped */}
      <div className="-mx-1 min-h-0 overflow-hidden">
        {/* Padding (not margins) carries the gap to neighbouring fields, so a collapsed block takes zero space */}
        <div className={cn('space-y-5 px-1', position === 'above' ? 'pb-5 pt-1' : 'pb-1 pt-5')}>{children}</div>
      </div>
    </div>
  );
}

// ---- Login / Register form ----------------------------------------------------

const COPY = {
  login: {
    title: 'Welcome Back',
    subtitle: 'Sign in to your admin account.',
    submit: 'Log In',
    switchPrompt: "Don't have an account?",
    switchAction: 'Sign up here',
  },
  register: {
    title: 'Create an Admin Account',
    subtitle: 'Register to manage LeadCode.',
    submit: 'Create Account',
    switchPrompt: 'Already have an account?',
    switchAction: 'Log in here',
  },
} as const;

type FieldErrors = Partial<Record<'name' | 'email' | 'password' | 'confirmPassword', string>>;

function AuthForm({ onForgot }: { onForgot: () => void }) {
  const { signIn, signUp } = useAuth();
  const [isLoginMode, setIsLoginMode] = useState(true);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [errors, setErrors] = useState<FieldErrors>({});
  // An expired/invalid email-confirmation link lands here with the error in the URL.
  const [formError, setFormError] = useState<string | null>(initialAuthUrlError);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  /** Set when login fails because the email is unconfirmed — enables "Resend". */
  const [unconfirmedEmail, setUnconfirmedEmail] = useState<string | null>(null);
  const [resending, setResending] = useState(false);

  const resend = async () => {
    if (!unconfirmedEmail) return;
    setResending(true);
    try {
      await authService.resendConfirmation(unconfirmedEmail);
      setFormError(null);
      setUnconfirmedEmail(null);
      setNotice(`A new confirmation link was sent to ${unconfirmedEmail}.`);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setResending(false);
    }
  };

  const copy = isLoginMode ? COPY.login : COPY.register;

  const toggleMode = () => {
    setIsLoginMode((m) => !m);
    // Email carries over between modes; secrets and messages don't.
    setPassword('');
    setConfirmPassword('');
    setErrors({});
    setFormError(null);
    setNotice(null);
    setUnconfirmedEmail(null);
  };

  const validate = (): FieldErrors => {
    const next: FieldErrors = {};
    if (!isLoginMode && !fullName.trim()) next.name = 'Full name is required.';
    if (!email.trim()) next.email = 'Email is required.';
    else if (!isValidEmail(email)) next.email = 'Enter a valid email address.';
    if (!password) next.password = 'Password is required.';
    else if (!isLoginMode && password.length < MIN_PASSWORD_LENGTH) next.password = `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
    if (!isLoginMode) {
      if (!confirmPassword) next.confirmPassword = 'Confirm your password.';
      else if (confirmPassword !== password) next.confirmPassword = 'Passwords do not match.';
    }
    return next;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next = validate();
    setErrors(next);
    setFormError(null);
    setNotice(null);
    setUnconfirmedEmail(null);
    if (Object.keys(next).length) return;

    const cleanEmail = email.trim();
    setLoading(true);
    try {
      if (isLoginMode) {
        // On success the auth store loads the profile and the router moves on (dashboard or account status).
        await signIn({ email: cleanEmail, password });
        return;
      }
      // The admin_profiles row is created by the database trigger from this sign-up (full_name via metadata).
      const { needsEmailConfirmation } = await signUp({ name: fullName.trim(), email: cleanEmail, password });
      if (needsEmailConfirmation) {
        // Back to login with the email prefilled.
        setIsLoginMode(true);
        setPassword('');
        setConfirmPassword('');
        setNotice(`Account created. We sent a confirmation link to ${cleanEmail}. Confirm your email, then log in. A Super Admin must approve your account before you can access the dashboard.`);
      }
      // Without email confirmation Supabase signs the user in immediately and the router takes over.
    } catch (err) {
      setFormError(errorMessage(err));
      if ((err as { code?: string }).code === 'email_not_confirmed') setUnconfirmedEmail(cleanEmail);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {/* key re-runs the fade when the mode changes */}
      <div key={isLoginMode ? 'login' : 'register'} className="fade-in mb-8">
        <span className="mb-4 inline-flex items-center gap-2 rounded-full bg-orange-50 px-3 py-1 text-xs font-medium text-orange-700 ring-1 ring-inset ring-orange-200">
          <span className="h-1.5 w-1.5 rounded-full bg-orange-500" /> Admin portal
        </span>
        <h2 className="text-3xl font-semibold tracking-tight text-gray-900">{copy.title}</h2>
        <p className="mt-2 text-sm text-gray-500">{copy.subtitle}</p>
      </div>

      <form onSubmit={submit} noValidate>
        {formError ? (
          <div className="mb-5">
            <Alert tone="error">
              {formError}
              {unconfirmedEmail && (
                <button
                  type="button"
                  onClick={resend}
                  disabled={resending}
                  className="mt-1 block font-semibold text-red-800 underline hover:text-red-900 disabled:opacity-60"
                >
                  {resending ? 'Sending…' : 'Resend confirmation email'}
                </button>
              )}
            </Alert>
          </div>
        ) : (
          notice && <div className="mb-5"><Alert tone="success">{notice}</Alert></div>
        )}

        {/* Register only: Full name (collapses above Email) */}
        <Collapse open={!isLoginMode} position="above">
            <Field id="auth-name" label="Full Name" icon={User} error={errors.name}>
              <input
                id="auth-name"
                type="text"
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Enter full name..."
                aria-invalid={!!errors.name || undefined}
                className={cn(inputClass, errors.name && invalidClass)}
              />
            </Field>
        </Collapse>

        <div className="space-y-5">
          <Field id="auth-email" label="Email" icon={Mail} error={errors.email}>
            <input
              id="auth-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Enter email..."
              aria-invalid={!!errors.email || undefined}
              className={cn(inputClass, errors.email && invalidClass)}
            />
          </Field>

          <Field
            id="auth-password"
            label="Password"
            icon={Lock}
            error={errors.password}
            trailing={
              isLoginMode ? (
                <button type="button" onClick={onForgot} className="fade-in text-sm font-medium text-purple-600 hover:text-purple-700 hover:underline">
                  Forgot password?
                </button>
              ) : (
                <span className="fade-in text-xs text-gray-400">Min. {MIN_PASSWORD_LENGTH} characters</span>
              )
            }
          >
            <PasswordInput
              id="auth-password"
              value={password}
              onChange={setPassword}
              invalid={!!errors.password}
              autoComplete={isLoginMode ? 'current-password' : 'new-password'}
            />
          </Field>
        </div>

        {/* Register only: Confirm password */}
        <Collapse open={!isLoginMode} position="below">
          <Field id="auth-confirm" label="Confirm Password" icon={Lock} error={errors.confirmPassword}>
            <PasswordInput
              id="auth-confirm"
              value={confirmPassword}
              onChange={setConfirmPassword}
              invalid={!!errors.confirmPassword}
              autoComplete="new-password"
              placeholder="Re-enter password..."
            />
          </Field>
        </Collapse>

        <div className="mt-6">
          <PrimaryButton loading={loading}>{copy.submit}</PrimaryButton>
        </div>
      </form>

      <p className="mt-6 text-center text-sm text-gray-500">
        {copy.switchPrompt}{' '}
        <button
          type="button"
          onClick={toggleMode}
          className="rounded font-semibold text-purple-600 hover:text-purple-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/40"
        >
          {copy.switchAction}
        </button>
      </p>

      <div className="mt-8 flex items-center gap-3 rounded-xl border border-lime-200 bg-lime-50/60 px-4 py-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-lime-500/15 text-lime-700">
          <Lock className="h-4 w-4" />
        </span>
        <p className="text-xs text-gray-600">Access is limited to authorized DEVCON Kids administrators.</p>
      </div>
    </>
  );
}

// ---- Forgot password form -----------------------------------------------------

function ForgotPasswordForm({ onBack }: { onBack: () => void }) {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isValidEmail(email)) {
      setError('Enter a valid email address.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await authService.requestPasswordReset(email.trim());
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <button type="button" onClick={onBack} className="mb-8 inline-flex items-center gap-1.5 text-sm font-medium text-gray-500 hover:text-gray-800">
        <ArrowLeft className="h-4 w-4" /> Back to login
      </button>
      <div className="mb-8">
        <h2 className="text-3xl font-semibold tracking-tight text-gray-900">Reset your password</h2>
        <p className="mt-2 text-sm text-gray-500">Enter your account email and we'll send you a reset link.</p>
      </div>

      <form onSubmit={submit} noValidate className="space-y-5">
        {sent && <Alert tone="success">If an account exists for that email, a reset link is on its way.</Alert>}
        <Field id="reset-email" label="Email" icon={Mail} error={error ?? undefined}>
          <input
            id="reset-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Enter email..."
            className={cn(inputClass, error && invalidClass)}
          />
        </Field>
        <PrimaryButton loading={loading}>Send reset link</PrimaryButton>
      </form>
    </>
  );
}
