'use client';

import { createContext, useCallback, useContext, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { authApi } from '@/services';
import type { AuthMe, Role, User } from '@/types';

interface AuthContextValue {
  me: AuthMe | null;
  user: AuthMe['user'] | null;
  role: Role | undefined;
  accessibleClientIds: string[] | null;
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
  login: (email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const meQuery = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: async () => (await authApi.me()).data,
    retry: false,
    staleTime: 30_000,
  });

  useEffect(() => {
    const onUnauthorized = () => {
      queryClient.setQueryData(['auth', 'me'], null);
    };
    window.addEventListener('incidentx:unauthorized', onUnauthorized);
    return () => window.removeEventListener('incidentx:unauthorized', onUnauthorized);
  }, [queryClient]);

  useEffect(() => {
    if (meQuery.isError) queryClient.setQueryData(['auth', 'me'], null);
  }, [meQuery.isError, queryClient]);

  const login = useCallback(
    async (email: string, password: string) => {
      const result = await authApi.login({ email, password });
      await queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
      return result.data.user;
    },
    [queryClient],
  );

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      queryClient.clear();
      queryClient.setQueryData(['auth', 'me'], null);
      router.replace('/login');
    }
  }, [queryClient, router]);

  const me = meQuery.data ?? null;
  const value: AuthContextValue = {
    me,
    user: me?.user ?? null,
    role: me?.user.role,
    accessibleClientIds: me?.accessibleClientIds ?? null,
    isLoading: meQuery.isLoading && !meQuery.isError,
    isError: meQuery.isError,
    refetch: () => void meQuery.refetch(),
    login,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
