import { useEffect, useState } from 'react';
import { adminApi, useAdminAccess } from '../lib/adminApi';
import { AdminLoginForm } from '../components/AdminLoginForm';
import AdminNav from '../components/AdminNav';

interface TemplateOption {
  id: string;
  name: string;
}

export default function SendTestEmailPage() {
  const { state, reason, login } = useAdminAccess();
  const [templates, setTemplates] = useState<TemplateOption[]>([]);
  const [templateId, setTemplateId] = useState('');
  const [to, setTo] = useState('');
  const [vars, setVars] = useState({ connector_id: 'C1', transaction_id: '123456789', event_code: 'manual-test', timestamp: new Date().toISOString() });
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (state === 'granted') {
      adminApi.get('/admin/email-templates').then((r) => setTemplates(r.data.templates || []));
    }
  }, [state]);

  async function handlePreview() {
    if (!templateId) return;
    const t = await adminApi.get(`/admin/email-templates/${templateId}`);
    const r = await adminApi.post('/admin/email-templates/preview', {
      subject: t.data.template.subject,
      bodyHtml: t.data.template.body_html,
      variables: vars,
    });
    setPreview({ subject: r.data.subject, html: r.data.html });
  }

  async function handleSend() {
    if (!templateId || !to.trim()) {
      setMessage('Select a template and enter a recipient address.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const r = await adminApi.post('/admin/send-test-email', { templateId, to: to.trim(), variables: vars });
      setMessage(`Result: ${r.data.status}`);
    } catch (err: any) {
      setMessage(`Error: ${err?.response?.data?.error || err.message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-4">
      <div className="max-w-5xl mx-auto">
        <div className="mb-6">
          <h1 className="text-4xl font-bold text-gray-900">Send Test Email</h1>
          <p className="text-gray-600">Send a manual test email with no survey, payment, or OCPP event needed. Follows the same mode/rate-limit safeguards as automatic notifications.</p>
        </div>
        <AdminNav />

        {state === 'connecting' && <p className="text-gray-500">Connecting…</p>}
        {state === 'denied' && <AdminLoginForm reason={reason} onLogin={login} />}

        {state === 'granted' && (
          <div className="bg-white rounded-xl shadow-md border border-gray-200 p-5 space-y-3">
            <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className="w-full border border-gray-300 rounded-lg px-3 py-2">
              <option value="">-- choose template --</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <input
              type="email"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="recipient@example.com"
              className="w-full border border-gray-300 rounded-lg px-3 py-2"
            />
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(vars) as Array<keyof typeof vars>).map((key) => (
                <input
                  key={key}
                  value={vars[key]}
                  onChange={(e) => setVars({ ...vars, [key]: e.target.value })}
                  placeholder={key}
                  className="border border-gray-300 rounded-lg px-3 py-2 text-sm"
                />
              ))}
            </div>
            <div className="flex gap-2">
              <button onClick={handlePreview} disabled={!templateId} className="px-4 py-2 bg-gray-700 text-white rounded-lg font-semibold hover:bg-gray-800 disabled:opacity-40">
                Preview
              </button>
              <button onClick={handleSend} disabled={busy || !templateId || !to.trim()} className="px-4 py-2 bg-green-600 text-white rounded-lg font-semibold hover:bg-green-700 disabled:opacity-40">
                📤 Send Test Email
              </button>
            </div>
            {message && <p className="text-sm text-gray-700">{message}</p>}
            {preview && (
              <div className="border border-gray-200 rounded-lg overflow-hidden">
                <div className="bg-gray-50 px-3 py-2 text-sm font-semibold">Subject: {preview.subject}</div>
                <iframe title="preview" className="w-full h-64" srcDoc={preview.html} />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
