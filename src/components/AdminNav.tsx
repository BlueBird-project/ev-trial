import { Link, useLocation } from 'react-router-dom';
import { logoutAdmin } from '../lib/adminApi';

const TABS = [
  { path: '/admin/integration-monitor', label: '📡 Integration Monitor' },
  { path: '/admin/charger-management', label: '🔌 Charger Management' },
  { path: '/admin/email-templates', label: '✉️ Email Templates' },
  { path: '/admin/event-mappings', label: '🔗 Event Mappings' },
  { path: '/admin/send-test-email', label: '📤 Send Test Email' },
  { path: '/admin/smtp-settings', label: '⚙️ SMTP Settings' },
];

export default function AdminNav() {
  const location = useLocation();

  async function handleLogout() {
    await logoutAdmin();
    window.location.reload();
  }

  return (
    <div className="bg-white rounded-xl shadow-md border border-gray-200 mb-6 p-2 flex flex-wrap gap-2">
      {TABS.map((tab) => (
        <Link
          key={tab.path}
          to={tab.path}
          className={`px-3 py-2 rounded-lg text-sm font-semibold transition ${
            location.pathname === tab.path ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
          }`}
        >
          {tab.label}
        </Link>
      ))}
      <Link to="/admin" className="ml-auto px-3 py-2 rounded-lg text-sm font-semibold bg-gray-200 text-gray-700 hover:bg-gray-300 transition">
        ← Admin Dashboard
      </Link>
      <button
        onClick={handleLogout}
        className="px-3 py-2 rounded-lg text-sm font-semibold bg-gray-200 text-gray-700 hover:bg-gray-300 transition"
      >
        Sign out
      </button>
    </div>
  );
}
