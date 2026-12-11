// Helpers for calling the Integration Monitor (backend /api/admin/*). Authorization lives
// ENTIRELY on the backend: no long-lived token is stored or embedded here. Access is granted
// via an HttpOnly session cookie (not readable by JS), issued either by /api/admin/bootstrap
// (local development auto-login, see ADMIN_LOCAL_AUTO_LOGIN) or by /api/admin/login (real
// username/password login, required in any non-local environment). A short-lived CSRF token is
// returned alongside the cookie and must be attached to every mutating request.
import axios from 'axios';
import { useEffect, useState, useCallback } from 'react';
import { API_URL } from './api';

const CSRF_STORAGE_KEY = 'admin_csrf_token';
// Set on Sign out so an (opt-in) local auto-login cannot silently log the user back in.
const EXPLICIT_LOGOUT_KEY = 'admin_explicit_logout';

function getCsrfToken(): string | null {
  return sessionStorage.getItem(CSRF_STORAGE_KEY);
}

function setCsrfToken(token: string | null) {
  if (token) sessionStorage.setItem(CSRF_STORAGE_KEY, token);
  else sessionStorage.removeItem(CSRF_STORAGE_KEY);
}

export const adminApi = axios.create({ baseURL: API_URL, withCredentials: true });

// Attach the CSRF token to every mutating request automatically; GET/HEAD/OPTIONS don't need it.
adminApi.interceptors.request.use((config) => {
  const method = (config.method || 'get').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const token = getCsrfToken();
    if (token) {
      config.headers = config.headers || {};
      (config.headers as Record<string, string>)['X-CSRF-Token'] = token;
    }
  }
  return config;
});

export interface BootstrapResult {
  granted: boolean;
  reason?: string;
  csrfToken?: string;
}

// Attempts to establish the automatic local session. If the backend is not in local
// auto-login mode (e.g. because mqtt-bridge is pointed at the real sandbox), returns granted:false
// with the reason, and the rest of the admin requests will simply return 401 (exposing nothing).
export async function requestLocalBootstrap(): Promise<BootstrapResult> {
  try {
    const existing = await adminApi.get<BootstrapResult>('/admin/session');
    if (existing.data.granted && existing.data.csrfToken) {
      setCsrfToken(existing.data.csrfToken);
      return existing.data;
    }
  } catch {
    // No active session: fall through to the local auto-login attempt.
  }
  if (localStorage.getItem(EXPLICIT_LOGOUT_KEY)) return { granted: false, reason: '' };
  try {
    const res = await adminApi.get<BootstrapResult>('/admin/bootstrap');
    if (res.data.granted && res.data.csrfToken) setCsrfToken(res.data.csrfToken);
    return res.data;
  } catch (err: any) {
    // 403 = auto-login not available here (the normal case): just show the login form.
    if (err?.response?.status === 403) return { granted: false, reason: '' };
    return { granted: false, reason: err?.response?.data?.reason || err.message || 'Could not reach the backend' };
  }
}

// Real username/password admin login. On success, stores the CSRF token for subsequent requests.
export async function loginAdmin(username: string, password: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await adminApi.post('/admin/login', { username, password });
    if (res.data?.granted && res.data?.csrfToken) {
      setCsrfToken(res.data.csrfToken);
      localStorage.removeItem(EXPLICIT_LOGOUT_KEY);
      return { ok: true };
    }
    return { ok: false, error: 'Login did not succeed' };
  } catch (err: any) {
    return { ok: false, error: err?.response?.data?.error || err.message || 'Could not reach the backend' };
  }
}

export async function logoutAdmin(): Promise<void> {
  localStorage.setItem(EXPLICIT_LOGOUT_KEY, '1');
  try {
    await adminApi.post('/admin/logout');
  } catch {
    // Best-effort: clear the local CSRF token regardless.
  }
  setCsrfToken(null);
}

export function adminEventsStreamUrl(): string {
  return `${API_URL}/admin/events/stream`;
}

// Hook shared by the admin pages (Email Templates, Event Mappings, Send Test Email, SMTP
// Settings, Charger Management): requests the automatic local session once and exposes the
// result, along with a `login` function pages can use to show an inline login form when
// auto-login isn't available (i.e. in any non-local environment).
export function useAdminAccess() {
  const [state, setState] = useState<'connecting' | 'granted' | 'denied'>('connecting');
  const [reason, setReason] = useState('');

  useEffect(() => {
    let cancelled = false;
    requestLocalBootstrap().then((result) => {
      if (cancelled) return;
      if (result.granted) setState('granted');
      else {
        setState('denied');
        setReason(result.reason || '');
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const result = await loginAdmin(username, password);
    if (result.ok) setState('granted');
    return result;
  }, []);

  return { state, reason, login };
}

