import { useEffect, useState } from 'react';
import { adminApi, useAdminAccess } from '../lib/adminApi';
import { AdminLoginForm } from '../components/AdminLoginForm';
import AdminNav from '../components/AdminNav';

interface EmailStatus {
  reachable?: boolean;
  dryRun?: boolean;
  emailMode?: string;
  realSmtpTestEnabled?: boolean;
  emailRecipientAllowlistSize?: number;
  smtpHost?: string | null;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpRequireTls?: boolean;
  smtpFrom?: string;
}

const MODE_LABELS: Record<string, string> = {
  local_demo: '🟢 LOCAL DEMO (Mailpit)',
  local_real_smtp_test: '🟡 LOCAL REAL SMTP TEST',
  ewh_production: '🔵 EWH PRODUCTION',
};

// Real status message based on mode/configuration. NEVER claims that production SMTP is
// operational unless it has been explicitly verified in this very session (Verify button).
function getStatusMessage(email: EmailStatus, configured: boolean, verified: boolean | null) {
  if (email.dryRun) {
    return { tone: 'yellow' as const, text: 'Dry-run active — all emails are simulated, none are sent (EMAIL_DRY_RUN=true).' };
  }
  if (email.emailMode === 'local_demo') {
    return { tone: 'green' as const, text: 'Local SMTP testing — emails are captured by Mailpit and are not delivered externally.' };
  }
  if (email.emailMode === 'local_real_smtp_test') {
    return { tone: 'yellow' as const, text: 'Real SMTP delivery enabled — messages are sent through the configured provider.' };
  }
  // ewh_production (or any other mode): report the real, verified state only.
  if (!configured) {
    return { tone: 'yellow' as const, text: 'No SMTP server configured yet — emails cannot be sent.' };
  }
  if (verified === true) {
    return { tone: 'green' as const, text: 'SMTP configured and verified as reachable (last connection test passed).' };
  }
  if (verified === false) {
    return { tone: 'red' as const, text: 'SMTP configured, but the last connection test FAILED — do not assume it is operational.' };
  }
  return { tone: 'yellow' as const, text: 'SMTP configured — not yet verified in this session. Use "Verify SMTP Connection" before relying on it.' };
}

const TONE_CLASSES: Record<'green' | 'yellow' | 'red', string> = {
  green: 'bg-green-50 border-green-300 text-green-800',
  yellow: 'bg-yellow-50 border-yellow-300 text-yellow-800',
  red: 'bg-red-50 border-red-300 text-red-800',
};

export default function SmtpSettingsPage() {
  const { state, reason, login } = useAdminAccess();
  const [email, setEmail] = useState<EmailStatus | null>(null);
  const [verifyMessage, setVerifyMessage] = useState('');
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verified, setVerified] = useState<boolean | null>(null);

  async function load() {
    const r = await adminApi.get('/admin/status');
    setEmail(r.data.emailNotifications || null);
  }

  useEffect(() => {
    if (state === 'granted') load();
  }, [state]);

  async function verify() {
    setVerifyBusy(true);
    setVerifyMessage('');
    try {
      const r = await adminApi.post('/admin/email-notifications/smtp-verify');
      setVerified(Boolean(r.data.ok));
      setVerifyMessage(r.data.ok ? '✓ SMTP connection OK (no email sent)' : `✕ ${r.data.error || 'verification failed'}`);
    } catch (err: any) {
      setVerified(false);
      setVerifyMessage(`✕ ${err?.response?.data?.error || err.message}`);
    } finally {
      setVerifyBusy(false);
    }
  }

  const configured = Boolean(email?.smtpHost);

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-4">
      <div className="max-w-3xl mx-auto">
        <div className="mb-6">
          <h1 className="text-4xl font-bold text-gray-900">SMTP Settings</h1>
          <p className="text-gray-600">Read-only view of the current SMTP configuration. Credentials are never shown here — configure them via environment variables / Docker secrets.</p>
        </div>
        <AdminNav />

        {state === 'connecting' && <p className="text-gray-500">Connecting…</p>}
        {state === 'denied' && <AdminLoginForm reason={reason} onLogin={login} />}

        {state === 'granted' && email && (
          <div className="bg-white rounded-xl shadow-md border border-gray-200 p-6 space-y-4">
            <div className="text-xl font-bold">{MODE_LABELS[email.emailMode || ''] || email.emailMode}</div>
            {(() => {
              const status = getStatusMessage(email, configured, verified);
              return <div className={`border rounded-lg p-4 text-sm ${TONE_CLASSES[status.tone]}`}>{status.text}</div>;
            })()}

            {!configured ? null : (
              <table className="w-full text-sm">
                <tbody>
                  <tr className="border-t border-gray-100">
                    <td className="py-2 font-semibold text-gray-600">Server</td>
                    <td className="py-2 font-mono">{email.smtpHost}</td>
                  </tr>
                  <tr className="border-t border-gray-100">
                    <td className="py-2 font-semibold text-gray-600">Port</td>
                    <td className="py-2 font-mono">{email.smtpPort}</td>
                  </tr>
                  <tr className="border-t border-gray-100">
                    <td className="py-2 font-semibold text-gray-600">TLS</td>
                    <td className="py-2">{email.smtpSecure ? 'Direct TLS' : email.smtpRequireTls ? 'STARTTLS required' : 'STARTTLS optional'}</td>
                  </tr>
                  <tr className="border-t border-gray-100">
                    <td className="py-2 font-semibold text-gray-600">From</td>
                    <td className="py-2 font-mono">{email.smtpFrom}</td>
                  </tr>
                  {email.emailMode === 'local_real_smtp_test' && (
                    <tr className="border-t border-gray-100">
                      <td className="py-2 font-semibold text-gray-600">Recipient allowlist</td>
                      <td className="py-2">
                        {email.emailRecipientAllowlistSize ? `${email.emailRecipientAllowlistSize} address(es) restricted` : 'None — any dynamic recipient accepted'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}

            <div className="flex gap-2 pt-2">
              <button onClick={verify} disabled={verifyBusy} className="px-4 py-2 bg-slate-700 text-white rounded-lg font-semibold hover:bg-slate-800 disabled:opacity-40">
                🔌 Verify SMTP Connection
              </button>
              <a href="/admin/send-test-email" className="px-4 py-2 bg-green-600 text-white rounded-lg font-semibold hover:bg-green-700">
                📤 Go to Send Test Email
              </a>
            </div>
            {verifyMessage && <p className="text-sm text-gray-700">{verifyMessage}</p>}

            <p className="text-xs text-gray-400 pt-4">
              To configure SMTP: set <code>SMTP_HOST</code>/<code>SMTP_PORT</code>/<code>SMTP_USER</code>/<code>SMTP_FROM</code> and a password via{' '}
              <code>SMTP_PASS_FILE</code> (Docker secret). See <code>.env.example</code> and <code>email-notifications/secrets/*.example</code>.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
