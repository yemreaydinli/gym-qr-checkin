import { createContext, useContext, useState, useCallback, useEffect } from 'react';
import {
  getStoredTokens,
  storeTokens,
  clearTokens,
  setRememberedGymId,
  safeJsonParse,
} from '../api/client';

const OwnerAuthContext = createContext(null);
const MemberAuthContext = createContext(null);

export function OwnerAuthProvider({ children }) {
  const [session, setSession] = useState(() => {
    const tokens = getStoredTokens('owner');
    const user = safeJsonParse(localStorage.getItem('qrgym_owner_user'));
    return tokens ? { tokens, user } : null;
  });

  const login = useCallback((tokens, user) => {
    storeTokens('owner', tokens);
    localStorage.setItem('qrgym_owner_user', JSON.stringify(user));
    setSession({ tokens, user });
  }, []);

  const logout = useCallback(() => {
    clearTokens('owner');
    localStorage.removeItem('qrgym_owner_user');
    setSession(null);
  }, []);

  useEffect(() => {
    function onExpired(e) {
      if (e.detail?.role === 'owner') logout();
    }
    function onRefreshed(e) {
      if (e.detail?.role === 'owner') {
        setSession((prev) => (prev ? { ...prev, tokens: e.detail.tokens } : prev));
      }
    }
    window.addEventListener('qrgym-auth-expired', onExpired);
    window.addEventListener('qrgym-token-refreshed', onRefreshed);
    return () => {
      window.removeEventListener('qrgym-auth-expired', onExpired);
      window.removeEventListener('qrgym-token-refreshed', onRefreshed);
    };
  }, [logout]);

  return (
    <OwnerAuthContext.Provider value={{ session, login, logout }}>
      {children}
    </OwnerAuthContext.Provider>
  );
}

export function MemberAuthProvider({ children }) {
  const [session, setSession] = useState(() => {
    const tokens = getStoredTokens('member');
    const user = safeJsonParse(localStorage.getItem('qrgym_member_user'));
    return tokens ? { tokens, user } : null;
  });

  const login = useCallback((tokens, user) => {
    storeTokens('member', tokens);
    localStorage.setItem('qrgym_member_user', JSON.stringify(user));
    if (user?.gym_id) {
      setRememberedGymId(user.gym_id);
    }
    setSession({ tokens, user });
  }, []);

  const logout = useCallback(() => {
    clearTokens('member');
    localStorage.removeItem('qrgym_member_user');
    setSession(null);
  }, []);

  useEffect(() => {
    function onExpired(e) {
      if (e.detail?.role === 'member') logout();
    }
    function onRefreshed(e) {
      if (e.detail?.role === 'member') {
        setSession((prev) => (prev ? { ...prev, tokens: e.detail.tokens } : prev));
      }
    }
    window.addEventListener('qrgym-auth-expired', onExpired);
    window.addEventListener('qrgym-token-refreshed', onRefreshed);
    return () => {
      window.removeEventListener('qrgym-auth-expired', onExpired);
      window.removeEventListener('qrgym-token-refreshed', onRefreshed);
    };
  }, [logout]);

  return (
    <MemberAuthContext.Provider value={{ session, login, logout }}>
      {children}
    </MemberAuthContext.Provider>
  );
}

export const useOwnerAuth = () => useContext(OwnerAuthContext);
export const useMemberAuth = () => useContext(MemberAuthContext);
