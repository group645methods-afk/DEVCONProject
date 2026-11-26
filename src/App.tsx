import { useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from '@/components/layout/AppLayout';
import { ToastProvider } from '@/components/ui';
import { AdminStoreProvider } from '@/store/AdminStore';
import LoginPage from '@/pages/Login/LoginPage';
import OverviewPage from '@/pages/Overview/OverviewPage';
import UsersPage from '@/pages/Users/UsersPage';
import ChaptersPage from '@/pages/Chapters/ChaptersPage';
import CampsPage from '@/pages/Camps/CampsPage';
import CampDetailPage from '@/pages/Camps/CampDetailPage';
import LessonsPage from '@/pages/Lessons/LessonsPage';
import SettingsPage from '@/pages/Settings/SettingsPage';

export default function App() {
  // Session flag — replace with your auth provider / token check.
  const [signedIn, setSignedIn] = useState(false);

  return (
    <ToastProvider>
      <BrowserRouter>
        {signedIn ? (
          // Data only loads once the user is signed in.
          <AdminStoreProvider>
            <Routes>
              <Route path="login" element={<Navigate to="/" replace />} />
              <Route element={<AppLayout onLogout={() => setSignedIn(false)} />}>
                <Route index element={<OverviewPage />} />
                <Route path="users" element={<UsersPage />} />
                <Route path="chapters" element={<ChaptersPage />} />
                <Route path="camps" element={<CampsPage />} />
                <Route path="camps/:campId" element={<CampDetailPage />} />
                <Route path="lessons" element={<LessonsPage />} />
                <Route path="settings" element={<SettingsPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </AdminStoreProvider>
        ) : (
          <Routes>
            <Route path="login" element={<LoginPage onLoginSuccess={() => setSignedIn(true)} />} />
            <Route path="*" element={<Navigate to="/login" replace />} />
          </Routes>
        )}
      </BrowserRouter>
    </ToastProvider>
  );
}
