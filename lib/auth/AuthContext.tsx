"use client";

import React, { createContext, useContext, useState, useEffect } from "react";
import type { UserRole } from "@/lib/types";

export interface AuthUser {
  username: string;
  role: UserRole;
  title: string;
}

interface AuthContextType {
  user: AuthUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (username: string, pass: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => void;
  isOwner: boolean;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  isAuthenticated: false,
  isLoading: true,
  login: async () => ({ success: false }),
  logout: () => {},
  isOwner: false,
});

const AUTH_STORAGE_KEY = "levelup_terminal_auth_session";

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Restore authenticated session from localStorage on mount
  useEffect(() => {
    try {
      const stored = localStorage.getItem(AUTH_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed && (parsed.role === "owner" || parsed.role === "staff")) {
          setUser(parsed);
        }
      }
    } catch {
      // Ignore parse errors
    } finally {
      setIsLoading(false);
    }
  }, []);

  const login = async (usernameInput: string, passwordInput: string) => {
    const username = (usernameInput || "").trim();
    const password = (passwordInput || "").trim();

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (res.ok && data?.success && data?.user) {
        const sessionUser: AuthUser = data.user;
        setUser(sessionUser);
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(sessionUser));
        return { success: true };
      }
      return {
        success: false,
        error: data?.error || "Invalid credentials. Please verify your username and password.",
      };
    } catch {
      return {
        success: false,
        error: "Unable to reach authentication server. Please check your connection.",
      };
    }
  };

  const logout = () => {
    setUser(null);
    localStorage.removeItem(AUTH_STORAGE_KEY);
    // Clear auth cookie on server; intentionally keep Owner Web Push subscription active
    // so Owner continues receiving push notifications while logged out.
    fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
  };

  const isOwner = user?.role === "owner";
  const isAuthenticated = !!user;

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated,
        isLoading,
        login,
        logout,
        isOwner,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
