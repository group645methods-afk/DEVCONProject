import { useCallback, useState } from 'react';
import { useToast } from '@/components/ui';
import { errorMessage } from '@/services/db';

/**
 * Runs a server action, shows a success or error toast, and reports success.
 * `busy` is true while any action started from this hook is running.
 */
export function useAction() {
  const notify = useToast();
  const [busy, setBusy] = useState(false);

  const run = useCallback(
    async (fn: () => Promise<unknown>, success?: string): Promise<boolean> => {
      setBusy(true);
      try {
        await fn();
        if (success) notify(success);
        return true;
      } catch (e) {
        notify(errorMessage(e), 'error');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [notify],
  );

  return { run, busy };
}
