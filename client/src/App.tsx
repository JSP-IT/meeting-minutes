import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router';
import { useAuth } from './auth.tsx';
import { useI18n } from './i18n/index.tsx';
import { Layout } from './components/Layout.tsx';
import { Loading, PageHeader } from './components/ui.tsx';
import { LoginPage, SetupPage } from './pages/AuthPages.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { MeetingsPage, NewMeetingPage } from './pages/MeetingsPage.tsx';
import { ImportMinutesPage } from './pages/ImportMinutesPage.tsx';
import { MeetingPage } from './pages/MeetingPage.tsx';
import { ActionsPage } from './pages/ActionsPage.tsx';
import { TemplateEditPage, TemplatesPage } from './pages/TemplatesPage.tsx';
import { SettingsPage, UsersPage } from './pages/AdminPages.tsx';

function NotFound() {
  const { t } = useI18n();
  return (
    <>
      <PageHeader title={t('notFound.title')} subtitle={t('notFound.text')} />
      <Link to="/" className="button">
        {t('nav.dashboard')}
      </Link>
    </>
  );
}

export function AppRoutes() {
  const { status, user, canEdit, isAdmin } = useAuth();
  if (!status) return <Loading />;
  if (status.setupRequired) return <SetupPage />;
  if (!user) return <LoginPage />;
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/meetings" element={<MeetingsPage />} />
        <Route path="/meetings/new" element={canEdit ? <NewMeetingPage /> : <Navigate to="/meetings" replace />} />
        <Route path="/meetings/import" element={canEdit ? <ImportMinutesPage /> : <Navigate to="/meetings" replace />} />
        <Route path="/meetings/:id" element={<MeetingPage />} />
        <Route path="/actions" element={<ActionsPage />} />
        <Route path="/templates" element={<TemplatesPage />} />
        <Route path="/templates/:id" element={canEdit ? <TemplateEditPage /> : <Navigate to="/templates" replace />} />
        <Route path="/users" element={isAdmin ? <UsersPage /> : <Navigate to="/" replace />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Layout>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}
