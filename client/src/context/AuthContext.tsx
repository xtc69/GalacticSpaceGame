import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type Player } from "../api/client";
import { connectSocket, disconnectSocket } from "../api/socket";

interface AuthContextValue {
  token: string | null;
  player: Player | null;
  loading: boolean;
  initializing: boolean;
  error: string | null;
  login: (username: string, password: string, rememberMe: boolean) => Promise<void>;
  register: (username: string, password: string, email: string) => Promise<void>;
  logout: () => void;
  refreshPlayer: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const LEGACY_STORAGE_KEY = "space.auth.token";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [player, setPlayer] = useState<Player | null>(null);
  const [loading, setLoading] = useState(false);
  const [initializing, setInitializing] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refreshPlayer = useCallback(async () => {
    if (!token) return;
    const me = await api.me(token);
    setPlayer(me);
  }, [token]);

  useEffect(() => {
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    let mounted = true;
    api.session()
      .then(({ token: sessionToken }) => {
        if (mounted) setToken(sessionToken);
      })
      .catch(() => {
        if (mounted) setToken(null);
      })
      .finally(() => {
        if (mounted) setInitializing(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!token) {
      setPlayer(null);
      disconnectSocket();
      return;
    }
    let active = true;
    connectSocket(token);
    api.me(token).then((me) => {
      if (active) setPlayer(me);
    }).catch(() => {
      if (active) {
        setToken(null);
        void api.logout().catch((err: unknown) => {
          console.error("Failed to clear invalid remembered login cookie:", err);
        });
      }
    });
    return () => {
      active = false;
      disconnectSocket();
    };
  }, [token]);

  const login = useCallback(async (username: string, password: string, rememberMe: boolean) => {
    setLoading(true);
    setError(null);
    try {
      const { token: newToken } = await api.login(username, password, rememberMe);
      if (newToken !== token) setPlayer(null);
      setToken(newToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
      throw err;
    } finally {
      setLoading(false);
    }
  }, [token]);

  const register = useCallback(async (username: string, password: string, email: string) => {
    setLoading(true);
    setError(null);
    try {
      const { token: newToken } = await api.register(username, password, email);
      if (newToken !== token) setPlayer(null);
      setToken(newToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed");
      throw err;
    } finally {
      setLoading(false);
    }
  }, [token]);

  const logout = useCallback(() => {
    setToken(null);
    void api.logout().catch((err: unknown) => {
      console.error("Failed to clear remembered login cookie:", err);
    });
  }, []);

  const value = useMemo(
    () => ({ token, player, loading, initializing, error, login, register, logout, refreshPlayer }),
    [token, player, loading, initializing, error, login, register, logout, refreshPlayer]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
