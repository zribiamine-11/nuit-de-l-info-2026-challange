import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";

/**
 * Session state. No password: the app opens a session for a role automatically
 * (explorer by default, or the last role chosen on this device). The session itself
 * lives in an HttpOnly cookie set by the server; JavaScript never sees the token.
 */

export type Role = "explorateur" | "qg";
export interface User {
  username: Role;
  role: Role;
  /** Demo scenario panel enabled on this server. */
  scenarios: boolean;
}

/** Fired by api.ts on any 401: the session expired or was revoked. */
export const UNAUTHORIZED_EVENT = "namib:unauthorized";

interface AuthState {
  status: "loading" | "error" | "in";
  user: User | null;
  /** Switch between the explorer and Star Command (QG). */
  switchRole: (role: Role) => Promise<void>;
}

const ROLE_KEY = "namib-role";
function savedRole(): Role {
  try {
    return localStorage.getItem(ROLE_KEY) === "qg" ? "qg" : "explorateur";
  } catch {
    return "explorateur";
  }
}

const AuthContext = createContext<AuthState>({
  status: "loading",
  user: null,
  switchRole: async () => {},
});

async function postJson(path: string, body: unknown) {
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Erreur ${res.status}`);
  return data;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<AuthState["status"]>("loading");

  const open = useCallback(async (role: Role) => {
    const u = (await postJson("/api/login", { username: role })) as unknown as User;
    try {
      localStorage.setItem(ROLE_KEY, role);
    } catch {
      /* private mode: role not remembered */
    }
    setUser(u);
    setStatus("in");
  }, []);

  /** Current session, or a new one for the remembered role. */
  const ensure = useCallback(async () => {
    try {
      const res = await fetch("/api/me");
      if (res.ok) {
        setUser((await res.json()) as User);
        setStatus("in");
        return;
      }
      await open(savedRole());
    } catch {
      setUser(null);
      setStatus("error");
    }
  }, [open]);

  useEffect(() => {
    void ensure();
    const onUnauthorized = () => void ensure();
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [ensure]);

  // Server unreachable at start: retry every 5 s until it answers.
  useEffect(() => {
    if (status !== "error") return;
    const t = window.setTimeout(() => void ensure(), 5000);
    return () => window.clearTimeout(t);
  }, [status, ensure]);

  const switchRole = useCallback(
    async (role: Role) => {
      await postJson("/api/logout", {}).catch(() => {});
      await open(role);
    },
    [open],
  );

  return <AuthContext.Provider value={{ status, user, switchRole }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
