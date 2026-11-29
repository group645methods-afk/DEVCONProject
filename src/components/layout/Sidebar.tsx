import { NavLink } from 'react-router-dom';
import { BarChart3, BookOpen, Building2, LayoutDashboard, LogOut, Megaphone, Settings, Tent, Users, X, type LucideIcon } from 'lucide-react';
import { useAuth } from '@/store/AuthStore';
import { NotificationsBell } from './NotificationsBell';
import type { AdminProfile } from '@/types';
import { cn, humanize, PLACEHOLDER } from '@/utils';
import { Logo } from './Logo';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  /** Hidden unless the signed-in role has this permission (pages also guard themselves; the database enforces it). */
  permission?: string;
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/users', label: 'Users and Roles', icon: Users, permission: 'users.view' },
  { to: '/chapters', label: 'Chapters', icon: Building2, permission: 'chapters.view' },
  { to: '/camps', label: 'Camps and Events', icon: Tent, permission: 'events.view' },
  { to: '/lessons', label: 'Lessons', icon: BookOpen, permission: 'lessons.view' },
  { to: '/announcements', label: 'Announcements', icon: Megaphone, permission: 'announcements.manage' },
  { to: '/reports', label: 'Reports', icon: BarChart3, permission: 'reports.view' },
  { to: '/settings', label: 'System Settings', icon: Settings },
];

interface SidebarProps {
  /** Signed-in admin from admin_profiles; placeholders while null. */
  profile: AdminProfile | null;
  mobileOpen: boolean;
  onClose: () => void;
  onLogout: () => void;
}

export function Sidebar({ profile, mobileOpen, onClose, onLogout }: SidebarProps) {
  const { can } = useAuth();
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
          <div className="hidden lg:block"><NotificationsBell /></div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white lg:hidden" aria-label="Close menu">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Signed in as — the authenticated admin's profile */}
        <div className="mx-4 mb-5 mt-5 rounded-xl border border-zinc-700/60 bg-zinc-800 px-4 py-3">
          <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">Signed in as</p>
          <p className="mt-0.5 truncate text-sm font-semibold text-white" title={profile?.full_name ?? undefined}>
            {profile?.full_name || PLACEHOLDER}
          </p>
          <p className="truncate text-xs text-zinc-400" title={profile?.email ?? undefined}>
            {profile?.email || PLACEHOLDER}
          </p>
          <div className="mt-2 flex items-center justify-between gap-2 border-t border-zinc-700/60 pt-2 text-xs">
            <span className="truncate font-medium text-zinc-200">{humanize(profile?.role)}</span>
            <span
              className={cn(
                'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
                profile?.status === 'active' ? 'bg-lime-500/15 text-lime-300' : 'bg-zinc-700 text-zinc-300',
              )}
            >
              <span className={cn('h-1.5 w-1.5 rounded-full', profile?.status === 'active' ? 'bg-lime-400' : 'bg-zinc-400')} aria-hidden />
              {humanize(profile?.status)}
            </span>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 space-y-1 overflow-y-auto px-3" aria-label="Main">
          <p className="px-3 pb-2 text-[11px] font-medium uppercase tracking-wider text-zinc-500">Menu</p>
          {NAV_ITEMS.filter((i) => !i.permission || can(i.permission)).map(({ to, label, icon: Icon, end }) => (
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
