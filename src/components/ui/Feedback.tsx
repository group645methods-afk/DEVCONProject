import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { AlertTriangle, Lock, RefreshCw } from 'lucide-react';
import { Button } from './Button';
import { Card } from './Card';
import { EmptyState } from './Misc';
import { Modal } from './Overlay';
import { FormField, TextArea } from './Inputs';

/** Shown when the signed-in role lacks the permission for a page. */
export function NoAccess({ permission }: { permission?: string }) {
  return (
    <Card>
      <EmptyState
        icon={Lock}
        title="You don't have access to this page"
        description={permission ? `Your role does not include the "${permission}" permission. Ask a Super Admin if you need it.` : undefined}
      />
    </Card>
  );
}

/** Load failure with a retry button. */
export function LoadError({ error, onRetry }: { error: Error | string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 sm:flex-row sm:items-center sm:justify-between">
      <span className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        {typeof error === 'string' ? error : error.message}
      </span>
      {onRetry && (
        <Button size="sm" variant="secondary" icon={RefreshCw} onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** Inline spinner for buttons and small areas. */
export function Spinner({ className = 'h-4 w-4' }: { className?: string }) {
  return <span className={`${className} inline-block animate-spin rounded-full border-2 border-current border-t-transparent opacity-70`} aria-label="Loading" />;
}

interface ReasonDialogProps {
  open: boolean;
  title: string;
  description?: ReactNode;
  label?: string;
  confirmLabel: string;
  /** Minimum length when a reason is required (0 = optional). */
  minLength?: number;
  tone?: 'danger' | 'primary';
  onCancel: () => void;
  onConfirm: (reason: string) => Promise<boolean | void>;
}

/** Asks for a reason or note, then runs the action. Stays open on failure. */
export function ReasonDialog({
  open, title, description, label = 'Reason', confirmLabel, minLength = 3, tone = 'primary', onCancel, onConfirm,
}: ReasonDialogProps) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setReason('');
      setError(null);
      setBusy(false);
    }
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < minLength) {
      setError(minLength > 0 ? `Please enter at least ${minLength} characters.` : null);
      return;
    }
    setBusy(true);
    const ok = await onConfirm(reason.trim());
    setBusy(false);
    if (ok === false) return;
  };

  return (
    <Modal
      open={open}
      onClose={() => !busy && onCancel()}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="reason-dialog-form" variant={tone === 'danger' ? 'danger' : 'primary'} disabled={busy}>
            {busy ? 'Working…' : confirmLabel}
          </Button>
        </>
      }
    >
      <form id="reason-dialog-form" onSubmit={submit} noValidate className="space-y-3">
        {description && <div className="text-sm text-gray-600">{description}</div>}
        <FormField label={minLength > 0 ? label : `${label} (optional)`} error={error ?? undefined}>
          {(id) => <TextArea id={id} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} autoFocus />}
        </FormField>
      </form>
    </Modal>
  );
}
