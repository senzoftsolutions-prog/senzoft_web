import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { getCurrentUser, requestLoginCode, signOut, verifyLoginCode, type AuthChallenge, type CurrentUser } from "../services/api/auth";
import { SESSION_EXPIRED_EVENT, tokenStore } from "../services/api/client";

type CandidateAuthValue = { user: CurrentUser | null; loading: boolean; login: (email: string) => Promise<AuthChallenge>; verify: (challengeId: string, code: string, onVerified?: () => Promise<void>) => Promise<void>; logout: () => void; restore: () => Promise<void> };
const CandidateAuthContext = createContext<CandidateAuthValue | null>(null);

export function CandidateAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const onExpired = () => { setUser(null); setLoading(false); };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  const restore = async () => {
    if (!tokenStore.access() && !tokenStore.refresh()) { setUser(null); setLoading(false); return; }
    try { const response = await getCurrentUser(); setUser(response.data.role === "CANDIDATE" ? response.data : null); }
    catch { signOut(); setUser(null); }
    finally { setLoading(false); }
  };
  useEffect(() => { void restore(); }, []);
  const login = (email: string) => requestLoginCode(email, "candidate");
  const verify = async (challengeId: string, code: string, onVerified?: () => Promise<void>) => {
    const verified = await verifyLoginCode(challengeId, code);
    const candidate = verified.user ?? (await getCurrentUser()).data;
    if (candidate.role !== "CANDIDATE") {
      signOut();
      throw new Error("This account does not have candidate portal access.");
    }
    await onVerified?.();
    setUser(candidate);
    setLoading(false);
  };
  const logout = () => { signOut(); setUser(null); };
  return <CandidateAuthContext.Provider value={{ user, loading, login, verify, logout, restore }}>{children}</CandidateAuthContext.Provider>;
}

export function useCandidateAuth() {
  const value = useContext(CandidateAuthContext);
  if (!value) throw new Error("useCandidateAuth must be used inside CandidateAuthProvider");
  return value;
}
