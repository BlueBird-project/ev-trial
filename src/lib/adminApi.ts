// Helpers para llamadas al Integration Monitor (backend /api/admin/*). La autorización vive
// ÍNTEGRAMENTE en el backend: no se guarda ni se incrusta ningún token aquí. El acceso se concede
// vía una cookie de sesión HttpOnly (no legible por JS) emitida por /api/admin/bootstrap, solo
// quien controla el backend decide si esa concesión es posible (ver ADMIN_LOCAL_AUTO_LOGIN).
import axios from 'axios';
import { useEffect, useState } from 'react';
import { API_URL } from './api';

export const adminApi = axios.create({ baseURL: API_URL, withCredentials: true });

export interface BootstrapResult {
  granted: boolean;
  reason?: string;
}

// Intenta establecer la sesión local automática. Si el backend no está en modo de auto-login
// local (p. ej. porque mqtt-bridge está contra el sandbox real), devuelve granted:false con el
// motivo, y el resto de peticiones admin simplemente devolverán 401 (sin exponer nada).
export async function requestLocalBootstrap(): Promise<BootstrapResult> {
  try {
    const res = await adminApi.get<BootstrapResult>('/admin/bootstrap');
    return res.data;
  } catch (err: any) {
    return { granted: false, reason: err?.response?.data?.reason || err.message || 'No se pudo contactar con el backend' };
  }
}

export function adminEventsStreamUrl(): string {
  return `${API_URL}/admin/events/stream`;
}

// Hook compartido por las páginas administrativas nuevas (Email Templates, Event Mappings, Send
// Test Email, SMTP Settings): solicita la sesión local automática una vez y expone el resultado,
// sin necesitar la conexión SSE en vivo (eso solo lo usa Integration Monitor).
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
