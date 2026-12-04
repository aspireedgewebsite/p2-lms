import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { StudentGender } from '../components/StudentGenderField';
import { api, ApiError, setCsrf, type ApiOne } from '../lib/api';

export type RegistrationResult = { delivered: boolean; resendAfterSeconds: number; delivery?: 'local' };

export type AuthMe = {
  user: { id: string; name: string; email: string; directStudent?: { studentCode: string; gender: StudentGender | null } | null };
  tenant: { id: string; name: string; slug: string } | null;
  roles: string[];
  scope: 'PLATFORM' | 'TENANT' | 'STUDENT';
  csrfToken: string;
};
type AuthContextValue = {
  me: AuthMe | null;
  loading: boolean;
  refresh: () => Promise<void>;
  login: (email: string, password: string, tenantSlug?: string, otp?: string, captchaToken?: string, method?: LoginMethod) => Promise<LoginChallenge | null>;
  logout: () => Promise<void>;
  register: (name: string, email: string, phone: string, password: string, confirmPassword: string, gender: string, captchaToken: string) => Promise<RegistrationResult>;
};
export type LoginMethod = 'email' | 'totp';
export type LoginChallenge = LoginMethod | 'choose';
const AuthContext = createContext<AuthContextValue | null>(null);
export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<AuthMe | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try { const response = await api<ApiOne<AuthMe>>('/auth/me'); setCsrf(response.data.csrfToken); setMe(response.data); }
    catch { setCsrf(''); setMe(null); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  // Student sessions expire after 15 idle minutes on the server. While the site stays open,
  // check in periodically to keep the session alive, and re-check when the tab becomes visible
  // so a session that expired while the device slept returns the student to sign-in.
  const studentSignedIn = me?.scope === 'STUDENT';
  useEffect(() => {
    if (!studentSignedIn) return;
    const check = async () => {
      try { const response = await api<ApiOne<AuthMe>>('/auth/me'); setCsrf(response.data.csrfToken); }
      catch (error) { if (error instanceof ApiError && error.status === 401) { setCsrf(''); setMe(null); } }
    };
    const timer = window.setInterval(() => void check(), 4 * 60 * 1000);
    const onVisible = () => { if (document.visibilityState === 'visible') void check(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [studentSignedIn]);
  async function login(email: string, password: string, tenantSlug?: string, otp?: string, captchaToken?: string, method?: LoginMethod) {
    const response = await api<ApiOne<{ csrfToken: string } | { challenge: LoginChallenge }>>('/auth/login', {
      method: 'POST', body: JSON.stringify({ email, password, tenantSlug, otp, method, captchaToken }),
    });
    if ('challenge' in response.data) return response.data.challenge;
    setCsrf(response.data.csrfToken);
    await refresh();
    return null;
  }
  async function register(name: string, email: string, phone: string, password: string, confirmPassword: string, gender: string, captchaToken: string) {
    const response = await api<ApiOne<RegistrationResult>>('/auth/register', { method: 'POST', body: JSON.stringify({ name, email, phone, password, confirmPassword, gender, captchaToken }) });
    return response.data;
  }
  async function logout() {
    try { await api('/auth/logout', { method: 'POST' }); }
    finally { setCsrf(''); setMe(null); }
  }
  return <AuthContext.Provider value={{ me, loading, refresh, login, logout, register }}>{children}</AuthContext.Provider>;
}
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('AuthProvider missing.');
  return context;
}
