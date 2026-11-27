// Helpers for calling the Integration Monitor (backend /api/admin/*). Authorization lives
// ENTIRELY on the backend: no token is stored or embedded here. Access is granted
// via an HttpOnly session cookie (not readable by JS) issued by /api/admin/bootstrap; only
// whoever controls the backend decides whether that grant is possible (see ADMIN_LOCAL_AUTO_LOGIN).
import axios from 'axios';
import { useEffect, useState } from 'react';
import { API_URL } from './api';

export const adminApi = axios.create({ baseURL: API_URL, withCredentials: true });

export interface BootstrapResult {
  granted: boolean;
  reason?: string;
}

// Attempts to establish the automatic local session. If the backend is not in local
// auto-login mode (e.g. because mqtt-bridge is pointed at the real sandbox), returns granted:false
// with the reason, and the rest of the admin requests will simply return 401 (exposing nothing).
export async function requestLocalBootstrap(): Promise<BootstrapResult> {
  try {
    const res = await adminApi.get<BootstrapResult>('/admin/bootstrap');
    return res.data;
  } catch (err: any) {
    return { granted: false, reason: err?.response?.data?.reason || err.message || 'Could not reach the backend' };
  }
}

export function adminEventsStreamUrl(): string {
  return `${API_URL}/admin/events/stream`;
}

// Hook shared by the new admin pages (Email Templates, Event Mappings, Send
// Test Email, SMTP Settings): requests the automatic local session once and exposes the result,
// without needing the live SSE connection (that's only used by Integration Monitor).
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
        setReason(result.reason || 'Access not granted');
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return { state, reason };
}
