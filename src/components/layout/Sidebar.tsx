import { NavLink } from 'react-router-dom';
import { BookOpen, Building2, LayoutDashboard, LogOut, Settings, Tent, Users, X, type LucideIcon } from 'lucide-react';
import type { Session } from '@/types';
import { cn, PLACEHOLDER } from '@/utils';
import { Logo } from './Logo';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/users', label: 'Users and Roles', icon: Users },
  { to: '/chapters', label: 'Chapters', icon: Building2 },
  { to: '/camps', label: 'Camps', icon: Tent },
  { to: '/lessons', label: 'Lessons', icon: BookOpen },
  { to: '/settings', label: 'System Settings', icon: Settings },
];

interface SidebarProps {
  /** Comes from the API; renders placeholders when null. */
  session: Session | null;
  mobileOpen: boolean;
  onClose: () => void;
  onLogout: () => void;
}

export function Sidebar({ session, mobileOpen, onClose, onLogout }: SidebarProps) {
  return (
    <>
      {/* Mobile backdrop */}
      <div className={cn('fixed inset-0 z-30 bg-black/50 lg:hidden', mobileOpen ? 'block' : 'hidden')} onClick={onClose} aria-hidden />

      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-zinc-900 text-zinc-300 transition-transform duration-200 lg:translate-x-0',
          mobileOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full',
        )}
      >
        {/* Logo area */}
        <div className="flex h-[72px] items-center justify-between border-b border-zinc-800 px-5">
          <Logo variant="dark" />
          <button onClick={onClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white lg:hidden" aria-label="Close menu">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Signed in as */}
        <div className="mx-4 mb-5 mt-5 rounded-xl border border-zinc-700/60 bg-zinc-800 px-4 py-3">
          <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">Signed in as</p>
          <p className="mt-0.5 truncate text-sm font-semibold text-white">{session?.displayRole || PLACEHOLDER}</p>
          <div className="mt-2 flex items-center gap-1.5 border-t border-zinc-700/60 pt-2 text-xs">
            <span className="text-zinc-400">Access scope:</span>
            <span className="truncate font-medium text-zinc-200">{session?.accessScope || PLACEHOLDER}</span>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 space-y-1 overflow-y-auto px-3" aria-label="Main">
          <p className="px-3 pb-2 text-[11px] font-medium uppercase tracking-wider text-zinc-500">Menu</p>
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={onClose}
              className={({ isActive }) =>
                cn(
                  'group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                  isActive ? 'bg-zinc-800 text-white' : 'text-zinc-300 hover:bg-zinc-800/60 hover:text-white',
                )
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && <span className="absolute inset-y-2 left-0 w-1 rounded-r-full bg-purple-500" aria-hidden />}
                  <Icon className={cn('h-[18px] w-[18px]', isActive ? 'text-purple-400' : 'text-zinc-500 group-hover:text-zinc-300')} />
                  {label}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        {/* Log out */}
        <div className="border-t border-zinc-800 p-3">
          <button
            onClick={onLogout}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
          >
            <LogOut className="h-[18px] w-[18px] text-zinc-500" />
            Log Out
          </button>
        </div>
      </aside>
    </>
  );
}
