import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle } from 'lucide-react';

interface LogoutConfirmModalProps {
  isOpen: boolean;
  /** Close without logging out (Cancel, backdrop click, Escape). */
  onClose: () => void;
  /** Perform the logout. */
  onConfirm: () => void;
  /** Disables the buttons while the logout request is in flight. */
  loading?: boolean;
}

export function LogoutConfirmModal({ isOpen, onClose, onConfirm, loading = false }: LogoutConfirmModalProps) {
  // Close on Escape and lock page scroll while open.
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !loading && onClose();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose, loading]);

  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      {/* Backdrop — blurred */}
      <div className="fade-in absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => !loading && onClose()} aria-hidden />

      {/* Modal container */}
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="logout-modal-title"
        aria-describedby="logout-modal-description"
        className="zoom-in-95 relative w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl ring-1 ring-black/5 sm:p-8"
      >
        {/* Top section */}
        <div className="flex items-start gap-5">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-purple-50 to-purple-100 ring-4 ring-purple-100/70">
            <AlertTriangle className="h-7 w-7 text-purple-600" strokeWidth={2.25} aria-hidden />
          </div>
          <div className="min-w-0 pt-1">
            <h2 id="logout-modal-title" className="text-xl font-bold tracking-tight text-gray-900">
              Log out of LeadCode Admin?
            </h2>
            <p id="logout-modal-description" className="mt-1.5 text-sm leading-relaxed text-gray-500">
              You'll need to sign in again to continue.
            </p>
          </div>
        </div>

        {/* Bottom section — buttons */}
        <div className="mt-8 flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="rounded-lg border border-gray-200 bg-transparent px-5 py-2.5 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            autoFocus
            className="inline-flex min-w-[104px] items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-purple-600 to-purple-700 px-5 py-2.5 text-sm font-bold text-white shadow-md shadow-purple-200 transition-all hover:from-purple-700 hover:to-purple-800 hover:shadow-lg hover:shadow-purple-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:ring-offset-2 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-70"
          >
            {loading && <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden />}
            {loading ? 'Logging out…' : 'Log out'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
