import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck } from 'lucide-react';
import { notificationsService } from '@/services/platform';
import type { AppNotification } from '@/types';
import { cn, formatDateTime } from '@/utils';

/** In-app notifications for the signed-in user (RLS: own rows only). Polls every 60 s while visible. */
export function NotificationsBell({ variant = 'dark' }: { variant?: 'dark' | 'light' }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const [list, count] = await Promise.all([notificationsService.list(20), notificationsService.unreadCount()]);
      setItems(list);
      setUnread(count);
      setFailed(false);
    } catch {
      setFailed(true); // e.g. notifications not migrated yet; the bell stays quiet
    }
  }, []);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => document.visibilityState === 'visible' && void load(), 60_000);
    return () => window.clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const markAll = async () => {
    await notificationsService.markRead(null).catch(() => 0);
    await load();
  };

  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => { setOpen((o) => !o); if (!open) void load(); }} aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} aria-expanded={open}
        className={cn('relative rounded-lg p-2 transition-colors', variant === 'dark' ? 'text-zinc-300 hover:bg-zinc-800 hover:text-white' : 'text-gray-500 hover:bg-gray-100')}>
        <Bell className="h-5 w-5" />
        {unread > 0 && <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-orange-500 px-1 text-[10px] font-bold text-white">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="absolute left-0 top-11 z-50 w-80 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-gray-100 px-4 py-2.5">
            <p className="text-sm font-semibold text-gray-900">Notifications</p>
            {unread > 0 && <button type="button" onClick={markAll} className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:text-brand-700"><CheckCheck className="h-3.5 w-3.5" /> Mark all read</button>}
          </div>
          <ul className="max-h-96 divide-y divide-gray-100 overflow-y-auto">
            {failed && <li className="px-4 py-6 text-center text-sm text-gray-400">Notifications are unavailable.</li>}
            {!failed && items.length === 0 && <li className="px-4 py-6 text-center text-sm text-gray-400">You're all caught up.</li>}
            {items.map((n) => (
              <li key={n.id}>
                <button type="button" className={cn('block w-full px-4 py-3 text-left hover:bg-gray-50', !n.read_at && 'bg-brand-50/40')}
                  onClick={async () => {
                    if (!n.read_at) await notificationsService.markRead([n.id]).catch(() => 0);
                    setOpen(false);
                    void load();
                    if (n.link) navigate(n.link);
                  }}>
                  <p className="flex items-center gap-2 text-sm font-medium text-gray-900">{!n.read_at && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-600" />}{n.title}</p>
                  {n.body && <p className="mt-0.5 line-clamp-2 text-xs text-gray-600">{n.body}</p>}
                  <p className="mt-1 text-[11px] text-gray-400">{formatDateTime(n.created_at)}</p>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
