import { lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppLayout } from '@/components/layout/AppLayout';
import { FullScreenLoader, SetupRequiredScreen } from '@/components/layout/AuthScreens';
import { ToastProvider } from '@/components/ui';
import { supabaseConfigError } from '@/services/supabase';
import { AdminStoreProvider } from '@/store/AdminStore';
import { AuthProvider, useAuth } from '@/store/AuthStore';
import LoginPage from '@/pages/Login/LoginPage';
import AccountStatusPage from '@/pages/Login/AccountStatusPage';
import ResetPasswordPage from '@/pages/Login/ResetPasswordPage';

// Dashboard pages load on demand (smaller first download).
const OverviewPage = lazy(() => import('@/pages/Overview/OverviewPage'));
const UsersPage = lazy(() => import('@/pages/Users/UsersPage'));
const ChaptersPage = lazy(() => import('@/pages/Chapters/ChaptersPage'));
const CampsPage = lazy(() => import('@/pages/Camps/CampsPage'));
const CampDetailPage = lazy(() => import('@/pages/Camps/CampDetailPage'));
const LessonsPage = lazy(() => import('@/pages/Lessons/LessonsPage'));
const SettingsPage = lazy(() => import('@/pages/Settings/SettingsPage'));
const LessonEditorPage = lazy(() => import('@/pages/Lessons/LessonEditorPage'));
const ReportsPage = lazy(() => import('@/pages/Reports/ReportsPage'));
const AnnouncementsPage = lazy(() => import('@/pages/Announcements/AnnouncementsPage'));

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}

/** Where the user was heading before being sent to /login. */
type FromState = { from?: string } | null;

function RedirectToLogin() {
  const location = useLocation();
  const from = location.pathname + location.search;
  return <Navigate to="/login" replace state={from !== '/' ? { from } : null} />;
}

function BackToDestination() {
  const state = useLocation().state as FromState;
  return <Navigate to={state?.from ?? '/'} replace />;
}

/** Route guard: which routes exist depends entirely on the auth status. */
function AppRoutes() {
  const { status } = useAuth();

  switch (status) {
    case 'config_error':
      return <SetupRequiredScreen problem={supabaseConfigError ?? 'Missing environment variables.'} />;

    case 'initializing':
      return <FullScreenLoader label="Restoring your session…" />;

    case 'loading_profile':
      return <FullScreenLoader label="Checking your account…" />;

    case 'signed_out':
      return (
        <Routes>
          <Route path="login" element={<LoginPage />} />
          <Route path="*" element={<RedirectToLogin />} />
        </Routes>
      );

    case 'password_recovery':
      return <ResetPasswordPage />;

    case 'granted':
      // Dashboard data only loads for active, authorized admins.
      return (
        <AdminStoreProvider>
          <Routes>
            <Route path="login" element={<BackToDestination />} />
            <Route path="account-status" element={<Navigate to="/" replace />} />
            <Route element={<AppLayout />}>
              <Route index element={<OverviewPage />} />
              <Route path="users" element={<UsersPage />} />
              <Route path="chapters" element={<ChaptersPage />} />
              <Route path="camps" element={<CampsPage />} />
              <Route path="camps/:campId" element={<CampDetailPage />} />
              <Route path="lessons" element={<LessonsPage />} />
              <Route path="lessons/:lessonId" element={<LessonEditorPage />} />
              <Route path="announcements" element={<AnnouncementsPage />} />
              <Route path="reports" element={<ReportsPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </AdminStoreProvider>
      );

    default:
      // pending | disabled | unauthorized_role | no_profile | profile_error
      return (
        <Routes>
          <Route path="account-status" element={<AccountStatusPage />} />
          <Route path="*" element={<Navigate to="/account-status" replace />} />
        </Routes>
      );
  }
}
