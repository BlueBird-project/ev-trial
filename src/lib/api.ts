export function resolveApiUrl() {
  const configured = import.meta.env.VITE_API_URL as string | undefined;

  if (configured && configured.trim().length > 0) {
    return configured.replace(/\/$/, '');
  }

  return '/api';
}

export const API_URL = resolveApiUrl();