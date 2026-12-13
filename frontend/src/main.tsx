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
