import { useState, type FormEvent } from 'react';

interface AdminLoginFormProps {
  reason?: string;
  onLogin: (username: string, password: string) => Promise<{ ok: boolean; error?: string }>;
}

// Shown on every admin page when there is no active session (i.e. ADMIN_LOCAL_AUTO_LOGIN is
// disabled, which is always the case outside local development). Lets an administrator log in
// with a username/password previously created via ADMIN_BOOTSTRAP_USERNAME/ADMIN_BOOTSTRAP_PASSWORD.
export function AdminLoginForm({ reason, onLogin }: AdminLoginFormProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!username || !password) return;
    setSubmitting(true);
    setError(null);
    const result = await onLogin(username, password);
    setSubmitting(false);
    if (!result.ok) setError(result.error || 'Login failed');
  }

  return (
    <div className="max-w-sm mx-auto mt-8 p-6 border rounded-lg bg-white shadow-sm">
      <h2 className="text-lg font-semibold mb-2">Admin sign in</h2>
      {reason && reason !== 'ADMIN_LOCAL_AUTO_LOGIN is not enabled in this environment' && (
        <p className="text-sm text-gray-500 mb-3">{reason}</p>
      )}
      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <label className="block text-sm font-medium text-gray-700">Username</label>
          <input
            type="text"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="mt-1 w-full border rounded px-3 py-2"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700">Password</label>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full border rounded px-3 py-2"
          />
        </div>
        {error && <p className="text-sm text-red-700">{error}</p>}
        <button
          type="submit"
          disabled={submitting || !username || !password}
          className="w-full bg-blue-600 text-white rounded px-3 py-2 disabled:opacity-50"
        >
          {submitting ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
