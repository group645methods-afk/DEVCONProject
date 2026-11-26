import { useState } from 'react';
import { Outlet } from 'react-router-dom';
import { Menu } from 'lucide-react';
import { Sidebar } from './Sidebar';
import { Logo } from './Logo';
import { LogoutConfirmModal } from '@/components/modals/LogoutConfirmModal';
import { useAdminStore } from '@/store/AdminStore';
import { api } from '@/services/api';

export function AppLayout({ onLogout }: { onLogout: () => void }) {
  const { session } = useAdminStore();
  const [mobileOpen, setMobileOpen] = useState(false);

  // Logout confirmation modal
  const [isOpen, setIsOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const confirmLogout = async () => {
    setLoggingOut(true);
    try {
      await api.logout();
    } finally {
      setLoggingOut(false);
      setIsOpen(false);
      onLogout();
    }
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <Sidebar
        session={session}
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
      </header>

      <main className="lg:pl-64">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <Outlet />
        </div>
      </main>

      <LogoutConfirmModal isOpen={isOpen} onClose={() => setIsOpen(false)} onConfirm={confirmLogout} loading={loggingOut} />
    </div>
  );
}
