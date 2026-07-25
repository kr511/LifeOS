import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { Navigate, Route, BrowserRouter as Router, Routes } from 'react-router-dom';
import { AppShell } from './components/app-shell.js';
import { LifeOsProvider } from './lib/lifeos.js';
import { AgentsRoute } from './routes/agents.js';
import { AutomationsRoute } from './routes/automations.js';
import {
  DevelopmentRoute,
  FinanceRoute,
  GamingRoute,
  HealthRoute,
  MediaRoute,
} from './routes/domains.js';
import { IntegrationsRoute } from './routes/integrations.js';
import { MoreRoute } from './routes/more.js';
import { OAuthCallbackRoute } from './routes/oauth-callback.js';
import { PrivacyRoute } from './routes/privacy.js';
import { ProjectsRoute } from './routes/projects.js';
import { ReportsRoute } from './routes/reports.js';
import { SearchRoute } from './routes/search.js';
import { SecondBrainRoute } from './routes/second-brain.js';
import { SettingsRoute } from './routes/settings.js';
import { TasksRoute } from './routes/tasks.js';
import { TimelineRoute } from './routes/timeline.js';
import { TodayRoute } from './routes/today.js';

/**
 * Query client.
 *
 * Reads hit the local store, so retries and refetch-on-focus would only add
 * noise. Failures here are real bugs, not flaky network calls.
 */
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
      staleTime: 5_000,
    },
  },
});

export function App() {
  return (
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        <Router>
          <LifeOsProvider>
            <Routes>
              {/* The OAuth callback renders outside the shell: it must be
                  reachable before anything else has finished loading. */}
              <Route path="/oauth/callback/:provider" element={<OAuthCallbackRoute />} />
              <Route
                path="*"
                element={
                  <AppShell>
                    <Routes>
                      <Route path="/" element={<Navigate to="/today" replace />} />
                      <Route path="/today" element={<TodayRoute />} />
                      <Route path="/timeline" element={<TimelineRoute />} />
                      <Route path="/tasks" element={<TasksRoute />} />
                      <Route path="/projects" element={<ProjectsRoute />} />
                      <Route path="/second-brain" element={<SecondBrainRoute />} />
                      <Route path="/search" element={<SearchRoute />} />
                      <Route path="/health" element={<HealthRoute />} />
                      <Route path="/finance" element={<FinanceRoute />} />
                      <Route path="/development" element={<DevelopmentRoute />} />
                      <Route path="/media" element={<MediaRoute />} />
                      <Route path="/gaming" element={<GamingRoute />} />
                      <Route path="/reports" element={<ReportsRoute />} />
                      <Route path="/agents" element={<AgentsRoute />} />
                      <Route path="/automations" element={<AutomationsRoute />} />
                      <Route path="/integrations" element={<IntegrationsRoute />} />
                      <Route path="/privacy" element={<PrivacyRoute />} />
                      <Route path="/settings" element={<SettingsRoute />} />
                      <Route path="/more" element={<MoreRoute />} />
                      <Route path="*" element={<NotFound />} />
                    </Routes>
                  </AppShell>
                }
              />
            </Routes>
          </LifeOsProvider>
        </Router>
      </QueryClientProvider>
    </React.StrictMode>
  );
}

function NotFound() {
  return (
    <div className="py-16 text-center">
      <h1 className="text-lg font-semibold">Seite nicht gefunden</h1>
      <p className="mt-1 text-sm text-[var(--color-muted-foreground)]">
        Diese Route existiert nicht.
      </p>
    </div>
  );
}
