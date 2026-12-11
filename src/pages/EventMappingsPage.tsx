import { useEffect, useState } from 'react';
import { adminApi, useAdminAccess } from '../lib/adminApi';
import { AdminLoginForm } from '../components/AdminLoginForm';
import AdminNav from '../components/AdminNav';

interface Mapping {
  id: number;
  event_type: 'started' | 'stopped' | 'issue';
  issue_code: string | null;
  template_id: string;
  template_name: string;
  is_active: 0 | 1;
  is_demo: 0 | 1;
}

interface TemplateOption {
  id: string;
  name: string;
}

export default function EventMappingsPage() {
  const { state, reason, login } = useAdminAccess();
  const [mappings, setMappings] = useState<Mapping[]>([]);
  const [templates, setTemplates] = useState<TemplateOption[]>([]);
  const [demoAvailable, setDemoAvailable] = useState(false);
  const [eventType, setEventType] = useState<'started' | 'stopped' | 'issue'>('started');
  const [issueCode, setIssueCode] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [message, setMessage] = useState('');

  async function loadAll() {
    try {
      const [m, t, s] = await Promise.all([
        adminApi.get('/admin/event-mappings'),
        adminApi.get('/admin/email-templates'),
        adminApi.get('/admin/status'),
      ]);
      setMappings(m.data.mappings || []);
      setTemplates(t.data.templates || []);
      setDemoAvailable(Boolean(s.data.demoModeAvailable));
    } catch {
      setMessage('Failed to load.');
    }
  }

  useEffect(() => {
    if (state === 'granted') loadAll();
  }, [state]);

  async function handleCreate() {
    if (!templateId) {
      setMessage('Select a template first.');
      return;
    }
    if (eventType === 'issue' && !issueCode.trim()) {
      setMessage('Issue code is required for event type "issue".');
      return;
    }
    try {
      await adminApi.post('/admin/event-mappings', {
        eventType,
        issueCode: eventType === 'issue' ? issueCode.trim() : undefined,
        templateId,
        isActive: false,
      });
      setMessage('Mapping created (inactive). Activate it explicitly with the toggle below.');
      setIssueCode('');
      setTemplateId('');
      await loadAll();
    } catch (err: any) {
      setMessage(`Error: ${err?.response?.data?.error || err.message}`);
    }
  }

  async function toggleActive(m: Mapping) {
    await adminApi.put(`/admin/event-mappings/${m.id}`, { isActive: !m.is_active });
    await loadAll();
  }

  async function handleDelete(id: number) {
    await adminApi.delete(`/admin/event-mappings/${id}`);
    await loadAll();
  }

  async function seedDemo() {
    try {
      await adminApi.post('/admin/event-mappings/seed-demo');
      setMessage('Demo mappings created and activated (started→Welcome, stopped→Finished).');
      await loadAll();
    } catch (err: any) {
      setMessage(`Error: ${err?.response?.data?.error || err.message}`);
    }
  }

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-4">
      <div className="max-w-7xl mx-auto">
        <div className="mb-6">
          <h1 className="text-4xl font-bold text-gray-900">Event Mappings</h1>
          <p className="text-gray-600">
            Associate OCPP events (started / stopped / issue:CODE) with an email template. <strong>No mapping is active by default</strong> — a
            fresh EWH install ships with this list empty.
          </p>
        </div>
        <AdminNav />

        {state === 'connecting' && <p className="text-gray-500">Connecting…</p>}
        {state === 'denied' && <AdminLoginForm reason={reason} onLogin={login} />}

        {state === 'granted' && (
          <>
            <div className="bg-white rounded-xl shadow-md border border-gray-200 p-5 mb-6">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-lg font-bold text-gray-900">New mapping</h2>
                {demoAvailable && (
                  <button onClick={seedDemo} className="px-3 py-1 bg-amber-600 text-white rounded text-sm font-semibold hover:bg-amber-700">
                    🌱 Seed demo mapping (local only)
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <select value={eventType} onChange={(e) => setEventType(e.target.value as any)} className="border border-gray-300 rounded-lg px-3 py-2">
                  <option value="started">started</option>
                  <option value="stopped">stopped</option>
                  <option value="issue">issue</option>
                </select>
                {eventType === 'issue' && (
                  <input
                    value={issueCode}
                    onChange={(e) => setIssueCode(e.target.value)}
                    placeholder="Issue code (e.g. CONNECTOR_FAULT)"
                    className="border border-gray-300 rounded-lg px-3 py-2"
                  />
                )}
                <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-2">
                  <option value="">-- choose template --</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <button onClick={handleCreate} className="px-4 py-2 bg-indigo-600 text-white rounded-lg font-semibold hover:bg-indigo-700">
                  Create (inactive)
                </button>
              </div>
              {message && <p className="text-sm text-gray-700 mt-3">{message}</p>}
            </div>

            <div className="bg-white rounded-xl shadow-md border border-gray-200 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-600 text-xs uppercase">
                  <tr>
                    <th className="px-4 py-2 text-left">Event</th>
                    <th className="px-4 py-2 text-left">Issue code</th>
                    <th className="px-4 py-2 text-left">Template</th>
                    <th className="px-4 py-2 text-left">Active</th>
                    <th className="px-4 py-2 text-left">Demo</th>
                    <th className="px-4 py-2 text-left">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {mappings.map((m) => (
                    <tr key={m.id} className="border-t border-gray-100">
                      <td className="px-4 py-2">{m.event_type}</td>
                      <td className="px-4 py-2 font-mono text-xs">{m.issue_code || '—'}</td>
                      <td className="px-4 py-2">{m.template_name}</td>
                      <td className="px-4 py-2">
                        <button
                          onClick={() => toggleActive(m)}
                          className={`px-2 py-1 rounded text-xs font-semibold ${m.is_active ? 'bg-green-100 text-green-800' : 'bg-gray-200 text-gray-700'}`}
                        >
                          {m.is_active ? '✓ Active' : 'Inactive'}
                        </button>
                      </td>
                      <td className="px-4 py-2 text-xs text-gray-500">{Boolean(m.is_demo) ? 'demo' : '—'}</td>
                      <td className="px-4 py-2">
                        <button onClick={() => handleDelete(m.id)} className="text-xs px-2 py-1 bg-red-100 text-red-700 rounded hover:bg-red-200">
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                  {mappings.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-gray-400">
                        No mappings yet — no automatic email will be sent for any event.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
