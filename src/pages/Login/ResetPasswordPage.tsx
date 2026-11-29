import { useState, type FormEvent } from 'react';
import { CenteredScreen } from '@/components/layout/AuthScreens';
import { getSupabase } from '@/services/supabase';
import { useAuth } from '@/store/AuthStore';

const MIN_PASSWORD_LENGTH = 8;

/** Opened from a Supabase password-reset email (PASSWORD_RECOVERY event). */
export default function ResetPasswordPage() {
  const { finishPasswordRecovery, signOut } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < MIN_PASSWORD_LENGTH) return setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
    if (password !== confirm) return setError('Passwords do not match.');
    setError(null);
    setLoading(true);
    const { error: err } = await getSupabase().auth.updateUser({ password });
    setLoading(false);
    if (err) return setError(err.message);
    finishPasswordRecovery(); // continue into the normal profile/access check
  };

  const input =
    'block h-12 w-full rounded-xl border border-gray-300 bg-white px-4 text-sm text-gray-900 shadow-sm focus:border-purple-500 focus:outline-none focus:ring-4 focus:ring-purple-500/15';

  return (
    <CenteredScreen>
      <form onSubmit={submit} noValidate className="rounded-2xl bg-white p-6 shadow-card ring-1 ring-gray-200 sm:p-8">
        <h1 className="text-xl font-semibold text-gray-900">Set a new password</h1>
        <p className="mt-1 text-sm text-gray-500">Choose a new password for your admin account.</p>
        {error && <p className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">{error}</p>}
        <label htmlFor="new-password" className="mt-5 block text-sm font-medium text-gray-700">New password</label>
        <input id="new-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={`mt-1.5 ${input}`} />
        <label htmlFor="new-password-confirm" className="mt-4 block text-sm font-medium text-gray-700">Confirm new password</label>
        <input id="new-password-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={`mt-1.5 ${input}`} />
        <button
          type="submit"
          disabled={loading}
          className="mt-6 w-full rounded-lg bg-purple-600 px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-purple-700 disabled:bg-purple-400"
        >
          {loading ? 'Saving…' : 'Save new password'}
        </button>
        <button type="button" onClick={() => void signOut()} className="mt-3 w-full text-sm font-medium text-gray-500 hover:text-gray-800">
          Cancel and log out
        </button>
      </form>
    </CenteredScreen>
  );
}
