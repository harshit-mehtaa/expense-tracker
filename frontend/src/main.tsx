import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { queryClient } from './lib/queryClient';
import { AuthProvider } from './contexts/AuthContext';
import { FYProvider } from './contexts/FYContext';
import { ToastProvider } from './contexts/ToastContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { ViewMemberProvider } from './contexts/ViewMemberContext';
import { HideAmountsProvider } from './contexts/HideAmountsContext';
import './index.css';
// Before any form schema parses: keeps zod 3's wording for default validation messages.
import './lib/zodMessages';

// Vercel Web Analytics and Speed Insights run only on production Vercel Demo deployments;
// Vite eliminates this block from self-hosted Docker builds and local dev so zero telemetry is sent.
if (import.meta.env.VITE_DEMO_MODE === 'true' && import.meta.env.PROD) {
  void import('@vercel/analytics')
    .then(({ inject }) => inject())
    .catch(() => {});
  void import('@vercel/speed-insights')
    .then(({ injectSpeedInsights }) => injectSpeedInsights({ framework: 'react' }))
    .catch(() => {});
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider>
      <HideAmountsProvider>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <ToastProvider>
              <AuthProvider>
                <ViewMemberProvider>
                  <FYProvider>
                    <App />
                  </FYProvider>
                </ViewMemberProvider>
              </AuthProvider>
            </ToastProvider>
          </BrowserRouter>
        </QueryClientProvider>
      </HideAmountsProvider>
    </ThemeProvider>
  </React.StrictMode>,
);
