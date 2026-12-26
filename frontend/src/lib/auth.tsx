import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocation } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { api, hasToken, setToken, setUnauthorizedHandler } from "./api";
import type { AuthResponse, User } from "./types";

interface AuthState {
  user: User | null;
  loading: boolean;
  isAdmin: boolean;
  /** True after the user pressed "Keluar" (not when a session expired). */
  signedOut: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (u: { name: string; email: string; phone: string; password: string }) => Promise<User>;
  logout: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(hasToken());
  const [signedOut, setSignedOut] = useState(false);
  const { pathname } = useLocation();

  // The flag only steers the redirect right after "Keluar"; later visits to a
  // protected page should ask the guest to sign in as usual.
  useEffect(() => {
    if (signedOut && pathname === "/") setSignedOut(false);
  }, [signedOut, pathname]);

  const clear = useCallback(() => {
    setToken(null);
    setUser(null);
    qc.clear();
  }, [qc]);
  const logout = useCallback(() => {
    setSignedOut(true);
    clear();
  }, [clear]);

  useEffect(() => {
    // An expired session is not a sign-out: protected pages send the user to sign in again.
    setUnauthorizedHandler(clear);
    if (!hasToken()) return;
    api
      .me()
      .then(setUser)
      .catch(() => clear())
      .finally(() => setLoading(false));
  }, [clear]);

  const value = useMemo<AuthState>(() => {
    const signIn = (res: AuthResponse) => {
      setToken(res.token);
      setSignedOut(false);
      // The schedule shows "your booking" only when signed in: refetch it.
      qc.invalidateQueries();
      setUser(res.user);
      return res.user;
    };
    return {
      user,
      loading,
      isAdmin: user?.role === "admin",
      signedOut,
      logout,
      login: async (email, password) => signIn(await api.login(email, password)),
      register: async (u) => signIn(await api.register(u)),
    };
  }, [user, loading, signedOut, logout, qc]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

/** After sign-in: back to the page the user came from (including a slot they picked), if their role may open it. */
export function afterLogin(u: User, from?: string) {
  if (!from || from.startsWith("/masuk") || from.startsWith("/daftar")) return u.role === "admin" ? "/admin" : "/";
  if (from.startsWith("/admin") && u.role !== "admin") return "/";
  return from;
}
