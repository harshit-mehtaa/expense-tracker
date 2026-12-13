import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import api, { setAccessToken } from '@/lib/api';

interface User {
  id: string;
  name: string;
  email: string;
  role: 'ADMIN' | 'MEMBER';
  avatarUrl?: string;
  colorTag?: string;
  mustChangePassword: boolean;
}

interface AuthContextValue {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const sessionRestored = useRef(false);
  const authEpoch = useRef(0);
  // Cached queries belong to whoever was signed in when they ran, and most query keys do
  // not name the user. Whenever the signed-in person changes, the cache goes with them,
  // so a member signing in on a shared browser never sees an admin's cached pages.
  const queryClient = useQueryClient();

  // Re-read a user who is already signed in (after they change their own details). A
  // failure keeps the session: a blip on /auth/me must not sign out someone whose save
  // just succeeded. A real expiry still signs them out, through the api client's 401
  // handling (refresh, then auth:logout).
  const refreshUser = useCallback(async () => {
    try {
      const response = await api.get<{ data: User }>('/auth/me');
      setUser(response.data.data);
    } catch {
      // Keep the current user; the error toast comes from the api client.
    }
  }, []);

  // Restore session on app load by attempting a token refresh.
  // The ref guard prevents React StrictMode's double-invoke from firing two concurrent refresh calls
  // (which would trigger the backend's token-reuse detection and nuke valid sessions).
  useEffect(() => {
    if (sessionRestored.current) return;
    sessionRestored.current = true;

    const restoreSession = async () => {
      const restoreEpoch = authEpoch.current;
      try {
        const response = await api.post<{ data: { accessToken: string } }>('/auth/refresh');
        if (authEpoch.current !== restoreEpoch) return;
        setAccessToken(response.data.data.accessToken);

        const me = await api.get<{ data: User }>('/auth/me');
        if (authEpoch.current !== restoreEpoch) return;
        setUser(me.data.data);
      } catch {
        if (authEpoch.current === restoreEpoch) {
          setUser(null);
          setAccessToken(null);
        }
      } finally {
        setIsLoading(false);
      }
    };

    restoreSession();
  }, []);

  // Listen for forced logout (e.g., refresh token expired)
  useEffect(() => {
    const handleLogout = () => {
      authEpoch.current += 1;
      setUser(null);
      setAccessToken(null);
      queryClient.clear();
    };
    window.addEventListener('auth:logout', handleLogout);
    return () => window.removeEventListener('auth:logout', handleLogout);
  }, [queryClient]);

  // The server refused a call because this account must change its password first
  // (see lib/api.ts): flag it, and ProtectedRoute sends the user to /change-password.
  useEffect(() => {
    const handleRequired = () => {
      setUser((current) => (current ? { ...current, mustChangePassword: true } : current));
    };
    window.addEventListener('auth:password-change-required', handleRequired);
    return () => window.removeEventListener('auth:password-change-required', handleRequired);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    authEpoch.current += 1;
    const response = await api.post<{ data: { user: User; accessToken: string } }>('/auth/login', {
      email,
      password,
    });
    setAccessToken(response.data.data.accessToken);
    queryClient.clear();
    setUser(response.data.data.user);
  }, [queryClient]);

  const logout = useCallback(async () => {
    authEpoch.current += 1;
    try {
      await api.post('/auth/logout');
    } finally {
      setAccessToken(null);
      setUser(null);
      queryClient.clear();
    }
  }, [queryClient]);

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isAuthenticated: !!user,
        login,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
