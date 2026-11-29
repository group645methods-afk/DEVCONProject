import { Suspense, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { AlertTriangle, Menu } from 'lucide-react';
import { NotificationsBell } from './NotificationsBell';
import { SCHEMA_MISSING_MESSAGE } from '@/services/db';
import { Sidebar } from './Sidebar';
import { Logo } from './Logo';
import { LogoutConfirmModal } from '@/components/modals/LogoutConfirmModal';
import { useToast } from '@/components/ui';
import { useAuth } from '@/store/AuthStore';

export function AppLayout() {
  const { profile, signOut, schemaMissing } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  // Logout confirmation modal
  const [isOpen, setIsOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const notify = useToast();

  // Supabase signOut clears the stored session; AuthStore then routes to /login.
  const confirmLogout = async () => {
    setLoggingOut(true);
    try {
      await signOut();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not log out. Please try again.', 'error');
      setLoggingOut(false);
      setIsOpen(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <Sidebar
        profile={profile}
        mobileOpen={mobileOpen}
        onClose={() => setMobileOpen(false)}
        onLogout={() => {
          setMobileOpen(false);
          setIsOpen(true);
        }}
      />

      {/* Mobile / tablet top bar */}
      <header className="sticky top-0 z-20 flex h-16 items-center gap-3 bg-zinc-900 px-4 lg:hidden">
        <button onClick={() => setMobileOpen(true)} className="rounded-lg p-2 text-zinc-300 hover:bg-zinc-800 hover:text-white" aria-label="Open menu">
          <Menu className="h-5 w-5" />
        </button>
        <Logo variant="dark" />
        <div className="ml-auto"><NotificationsBell /></div>
      </header>

      <main className="lg:pl-64">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {schemaMissing && (
            <div role="alert" className="mb-6 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              {profile?.role === 'super_admin'
                ? 'The database is on its original schema. Overview and Users and Roles work; Chapters, Camps and Events, Lessons, Announcements and Reports need the Supabase migrations in supabase/migrations (see README).'
                : SCHEMA_MISSING_MESSAGE}
            </div>
          )}
          <Suspense fallback={<div className="flex justify-center py-20 text-sm text-gray-400" role="status">Loading…</div>}>
            <Outlet />
          </Suspense>
        </div>
      </main>

      <LogoutConfirmModal isOpen={isOpen} onClose={() => setIsOpen(false)} onConfirm={confirmLogout} loading={loggingOut} />
    </div>
  );
}
