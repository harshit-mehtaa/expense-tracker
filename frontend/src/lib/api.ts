import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { readBlobText } from './download';

function getApiBaseURL(): string {
  const configured = import.meta.env.VITE_API_URL;
  if (!configured || typeof window === 'undefined') return configured ?? '/api';

  try {
    const configuredUrl = new URL(configured, window.location.origin);
    const currentUrl = new URL(window.location.origin);
    const localHosts = new Set(['localhost', '127.0.0.1', '0.0.0.0', '[::1]']);
    const isApiPath = configuredUrl.pathname.replace(/\/$/, '') === '/api';

    if (isApiPath && configuredUrl.origin === currentUrl.origin) return '/api';
    if (
      isApiPath
      && localHosts.has(configuredUrl.hostname)
      && localHosts.has(currentUrl.hostname)
      && configuredUrl.protocol === currentUrl.protocol
      && configuredUrl.port === currentUrl.port
    ) {
      return '/api';
    }
  } catch {
    // Fall through to the configured value.
  }

  return configured;
}

// Central Axios instance — all API calls go through here
// withCredentials: true is CRITICAL for HttpOnly refresh cookie to be sent
const api = axios.create({
  baseURL: getApiBaseURL(),
  withCredentials: true, // Required for HttpOnly cookie auth
  // Without this a hung backend leaves every query pending forever with no client-side
  // bound — React Query never retries, and the UI sits on a spinner indefinitely.
  // 30s is well above the slowest real call (a large bank-statement import).
  timeout: 30_000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Standalone static Demo Mode (used on Vercel): Vite statically eliminates this entire
// branch when VITE_DEMO_MODE is unset, keeping normal Docker builds at 0 KB overhead.
if (import.meta.env.VITE_DEMO_MODE === 'true') {
  let demoAdapterPromise: Promise<typeof import('@/demo/demoAdapter')> | null = null;
  api.defaults.adapter = async (config) => {
    demoAdapterPromise ??= import('@/demo/demoAdapter').catch((err) => {
      demoAdapterPromise = null;
      throw err;
    });
    const { demoAdapter } = await demoAdapterPromise;
    return demoAdapter(config);
  };
}

// Access token storage (in memory — not localStorage to avoid XSS)
let accessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

// Request interceptor — attach access token to every request
api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  if (accessToken && config.headers) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  return config;
});

// Response interceptor — handle 401 by attempting token refresh
let isRefreshing = false;
let failedQueue: Array<{
  resolve: (value: string) => void;
  reject: (reason: unknown) => void;
}> = [];

function processQueue(error: unknown, token: string | null = null): void {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token!);
    }
  });
  failedQueue = [];
}

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const originalRequest = error.config as InternalAxiosRequestConfig & { _retry?: boolean };

    // Never retry public auth endpoints. A stale refresh cookie should not interfere
    // with an explicit login attempt.
    const isRefreshEndpoint = originalRequest.url?.endsWith('/auth/refresh');
    const isLoginEndpoint = originalRequest.url?.endsWith('/auth/login');

    if (error.response?.status === 401 && !originalRequest._retry && !isRefreshEndpoint && !isLoginEndpoint) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        }).then((token) => {
          originalRequest.headers.Authorization = `Bearer ${token}`;
          return api(originalRequest);
        });
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        const response = await api.post<{ data: { accessToken: string } }>('/auth/refresh');
        const newToken = response.data.data.accessToken;
        setAccessToken(newToken);
        processQueue(null, newToken);
        originalRequest.headers.Authorization = `Bearer ${newToken}`;
        return api(originalRequest);
      } catch (refreshError) {
        processQueue(refreshError, null);
        // Too many requests is the server saying "not now", not "you're signed out": the
        // session is still good, and the next request will try the renewal again.
        if (axios.isAxiosError(refreshError) && refreshError.response?.status === 429) {
          return Promise.reject(refreshError);
        }
        setAccessToken(null);
        // Redirect to login — handled by AuthContext
        window.dispatchEvent(new CustomEvent('auth:logout'));
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }

    // A file download (responseType 'blob') gets its JSON error envelope back as a Blob
    // too. Decode it so the toast and callers see the server's message ("pg_dump is not
    // installed") rather than "Request failed (503)".
    const blobBody = error.response?.data;
    if (error.response && blobBody instanceof Blob && blobBody.type.includes('json')) {
      try {
        error.response.data = JSON.parse(await readBlobText(blobBody));
      } catch {
        // Not actually JSON: keep the Blob and fall back to the status-code message.
      }
    }

    // For all non-401 errors (and 401s that are not retried), dispatch a toast event.
    // Skip network errors that have no response (handled by queryClient onError).
    // Skip refresh/login 401s — those are handled by AuthContext/LoginPage.
    // A 413 from a proxy (nginx's body-size cap) is not our JSON envelope. Normalize it
    // so every caller — toast and inline errors reading response.data.message — agrees.
    if (error.response?.status === 413) {
      const body = error.response.data as { message?: unknown } | undefined;
      if (typeof body?.message !== 'string') {
        error.response.data = { success: false, message: 'File too large', code: 'FILE_TOO_LARGE' };
      }
    }

    // The server refuses everything but /auth/me and the change itself until a forced
    // password change is done (an admin reset can land mid-session). Say so once, to
    // AuthContext, which flags the user so the route guard opens the change page, rather
    // than toasting the same refusal for every query on screen.
    const code = (error.response?.data as { code?: unknown } | undefined)?.code;
    if (error.response?.status === 403 && code === 'PASSWORD_CHANGE_REQUIRED') {
      window.dispatchEvent(new CustomEvent('auth:password-change-required'));
      return Promise.reject(error);
    }

    if (error.response && !((isRefreshEndpoint || isLoginEndpoint) && error.response.status === 401)) {
      const data = error.response.data as { message?: string } | undefined;
      const message = data?.message ?? `Request failed (${error.response.status})`;
      window.dispatchEvent(new CustomEvent('api:error', { detail: { message } }));
    }

    return Promise.reject(error);
  },
);

export default api;
