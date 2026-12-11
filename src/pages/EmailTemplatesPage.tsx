import { useEffect, useState } from 'react';
import { adminApi, useAdminAccess } from '../lib/adminApi';
import { AdminLoginForm } from '../components/AdminLoginForm';
import AdminNav from '../components/AdminNav';
import TemplateEditor from '../components/TemplateEditor';

interface TemplateSummary {
  id: string;
  name: string;
  subject: string;
  is_demo: 0 | 1;
  updated_at: string;
}

interface TemplateFull extends TemplateSummary {
  body_html: string;
  body_text: string | null;
}

const SAMPLE_VARIABLES = {
  connector_id: 'C1',
  transaction_id: '123456789',
  event_code: 'started',
  timestamp: new Date().toISOString(),
};

export default function EmailTemplatesPage() {
  const { state, reason, login } = useAdminAccess();
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [selected, setSelected] = useState<TemplateFull | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [bodyHtml, setBodyHtml] = useState('');
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null);
  const [message, setMessage] = useState('');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  async function loadTemplates() {
    try {
      const res = await adminApi.get('/admin/email-templates');
      setTemplates(res.data.templates || []);
    } catch {
      setMessage('Failed to load templates.');
    }
  }

  useEffect(() => {
    if (state === 'granted') loadTemplates();
  }, [state]);

  function startNew() {
    setIsNew(true);
    setSelected(null);
    setName('');
    setSubject('');
    setBodyHtml('<p>Hello,</p><p>Your charging session at {{connector_id}} ({{event_code}}) — transaction {{transaction_id}} — at {{timestamp}}.</p>');
    setPreview(null);
    setMessage('');
  }

  async function openTemplate(id: string) {
    try {
      const res = await adminApi.get(`/admin/email-templates/${id}`);
      const t = res.data.template as TemplateFull;
      setSelected(t);
      setIsNew(false);
      setName(t.name);
      setSubject(t.subject);
      setBodyHtml(t.body_html);
      setPreview(null);
      setMessage('');
    } catch {
      setMessage('Failed to load template.');
    }
  }

  async function handlePreview() {
    try {
      const res = await adminApi.post('/admin/email-templates/preview', { subject, bodyHtml, variables: SAMPLE_VARIABLES });
      setPreview({ subject: res.data.subject, html: res.data.html });
    } catch (err: any) {
      setMessage(`Preview error: ${err?.response?.data?.error || err.message}`);
    }
  }

  async function handleSave() {
    if (!name.trim() || !subject.trim()) {
      setMessage('Name and subject are required.');
      return;
    }
    try {
      if (isNew) {
        await adminApi.post('/admin/email-templates', { name, subject, bodyHtml });
        setMessage('Template created.');
      } else if (selected) {
        await adminApi.put(`/admin/email-templates/${selected.id}`, { name, subject, bodyHtml });
        setMessage('Template saved.');
      }
      setIsNew(false);
      setSelected(null);
      await loadTemplates();
    } catch (err: any) {
      setMessage(`Error: ${err?.response?.data?.error || err.message}`);
    }
  }

  async function handleDuplicate(id: string) {
    await adminApi.post(`/admin/email-templates/${id}/duplicate`);
    await loadTemplates();
  }

  async function handleDelete(id: string) {
    try {
      await adminApi.delete(`/admin/email-templates/${id}`);
      setDeleteConfirmId(null);
      if (selected?.id === id) setSelected(null);
      await loadTemplates();
    } catch (err: any) {
      setMessage(`Error: ${err?.response?.data?.error || err.message}`);
      setDeleteConfirmId(null);
    }
  }

  const editing = isNew || selected !== null;

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-4">
      <div className="max-w-7xl mx-auto">
        <div className="mb-6">
          <h1 className="text-4xl font-bold text-gray-900">Email Templates</h1>
          <p className="text-gray-600">Create, edit and preview the email templates used by automatic notifications and manual test sends.</p>
        </div>
        <AdminNav />

        {state === 'connecting' && <p className="text-gray-500">Connecting…</p>}
        {state === 'denied' && <AdminLoginForm reason={reason} onLogin={login} />}

        {state === 'granted' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="bg-white rounded-xl shadow-md border border-gray-200 p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-lg font-bold text-gray-900">Templates</h2>
                <button onClick={startNew} className="px-3 py-1 bg-indigo-600 text-white rounded text-sm font-semibold hover:bg-indigo-700">
                  + New
                </button>
              </div>
              <ul className="space-y-2">
                {templates.map((t) => (
                  <li key={t.id} className="border border-gray-200 rounded-lg p-3">
                    <div className="flex items-center justify-between">
                      <button onClick={() => openTemplate(t.id)} className="text-left font-semibold text-gray-800 hover:text-indigo-600">
                        {t.name} {Boolean(t.is_demo) && <span className="text-xs text-amber-600">(demo)</span>}
                      </button>
                    </div>
                    <p className="text-xs text-gray-500 truncate">{t.subject}</p>
                    <div className="flex gap-2 mt-2">
                      <button onClick={() => handleDuplicate(t.id)} className="text-xs px-2 py-1 bg-gray-100 rounded hover:bg-gray-200">
                        Duplicate
                      </button>
                      {deleteConfirmId === t.id ? (
                        <>
                          <button onClick={() => handleDelete(t.id)} className="text-xs px-2 py-1 bg-red-600 text-white rounded">
                            Confirm delete
                          </button>
                          <button onClick={() => setDeleteConfirmId(null)} className="text-xs px-2 py-1 bg-gray-200 rounded">
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button onClick={() => setDeleteConfirmId(t.id)} className="text-xs px-2 py-1 bg-red-100 text-red-700 rounded hover:bg-red-200">
                          Delete
                        </button>
                      )}
                    </div>
                  </li>
                ))}
                {templates.length === 0 && <p className="text-sm text-gray-400">No templates yet.</p>}
              </ul>
            </div>

            <div className="lg:col-span-2 bg-white rounded-xl shadow-md border border-gray-200 p-5">
              {!editing && <p className="text-gray-400">Select a template to edit, or create a new one.</p>}
              {editing && (
                <div className="space-y-3">
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Template name"
                    className="w-full border border-gray-300 rounded-lg px-3 py-2"
                  />
                  <input
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Subject"
                    className="w-full border border-gray-300 rounded-lg px-3 py-2"
                  />
                  <p className="text-xs text-gray-500">
                    Available variables: <code>{'{{connector_id}}'}</code> <code>{'{{transaction_id}}'}</code> <code>{'{{event_code}}'}</code>{' '}
                    <code>{'{{timestamp}}'}</code>
                  </p>
                  <TemplateEditor value={bodyHtml} onChange={setBodyHtml} />
                  <div className="flex gap-2 pt-2">
                    <button onClick={handleSave} className="px-4 py-2 bg-green-600 text-white rounded-lg font-semibold hover:bg-green-700">
                      Save
                    </button>
                    <button onClick={handlePreview} className="px-4 py-2 bg-gray-700 text-white rounded-lg font-semibold hover:bg-gray-800">
                      Preview
                    </button>
                  </div>
                  {message && <p className="text-sm text-gray-700">{message}</p>}
                  {preview && (
                    <div className="border border-gray-200 rounded-lg mt-3 overflow-hidden">
                      <div className="bg-gray-50 px-3 py-2 text-sm font-semibold">Subject: {preview.subject}</div>
                      <iframe title="preview" className="w-full h-64" srcDoc={preview.html} />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
