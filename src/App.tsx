import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './contexts/AuthContext.tsx';
import { ToastProvider } from './contexts/ToastContext.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { AppShell } from './components/layout/AppShell.tsx';
import { ProtectedRoute } from './components/layout/ProtectedRoute.tsx';
import { AuthPage } from './pages/AuthPage.tsx';
import { OverviewPage } from './pages/OverviewPage.tsx';
import { ProjectsPage } from './pages/ProjectsPage.tsx';
import { ProjectDetailPage } from './pages/ProjectDetailPage.tsx';
import { DiscoveryConfigPage } from './pages/DiscoveryConfigPage.tsx';
import { TestLaboratoryPage } from './pages/TestLaboratoryPage.tsx';
import { ExecutionsPage } from './pages/ExecutionsPage.tsx';
import { DefectsPage } from './pages/DefectsPage.tsx';
import { ReportsPage } from './pages/ReportsPage.tsx';
import { IntegrationsPage } from './pages/IntegrationsPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export default function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <AuthProvider>
            <BrowserRouter>
              <Routes>
                <Route path="/auth" element={<AuthPage />} />
                <Route
                  path="/*"
                  element={
                    <ProtectedRoute>
                      <AppShell>
                        <Routes>
                          <Route path="/" element={<OverviewPage />} />
                          <Route path="/projects" element={<ProjectsPage />} />
                          <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
                          <Route path="/discovery" element={<DiscoveryConfigPage />} />
                          <Route path="/lab" element={<TestLaboratoryPage />} />
                          <Route path="/executions" element={<ExecutionsPage />} />
                          <Route path="/defects" element={<DefectsPage />} />
                          <Route path="/reports" element={<ReportsPage />} />
                          <Route path="/integrations" element={<IntegrationsPage />} />
                          <Route path="/settings" element={<SettingsPage />} />
                          <Route path="*" element={<Navigate to="/" replace />} />
                        </Routes>
                      </AppShell>
                    </ProtectedRoute>
                  }
                />
              </Routes>
            </BrowserRouter>
          </AuthProvider>
        </ToastProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
