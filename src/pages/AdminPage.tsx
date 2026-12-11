import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { adminApi, useAdminAccess } from '../lib/adminApi';
import { AdminLoginForm } from '../components/AdminLoginForm';
import * as XLSX from 'xlsx';
import { saveAs } from 'file-saver';

interface Session {
  session_id: string;
  charge_point_id: string;
  experimental_group: string;
  identity_type: string | null;
  user_preference: string | null;
  message_shown: string | null;
  duration_range: string | null;
  soc: number | null;
  battery_capacity: number | null;
  created_at: string;
  completed_at: string | null;
}

export default function AdminPage() {
  const { state, reason, login } = useAdminAccess();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterGroup, setFilterGroup] = useState<string>('');
  const [filterIdentity, setFilterIdentity] = useState<string>('');
  const [filterMessage, setFilterMessage] = useState<string>('');
  const [filterDuration, setFilterDuration] = useState<string>('');
  const [deleteStep, setDeleteStep] = useState<0 | 1 | 2>(0);
  const [stats, setStats] = useState({
    total: 0,
    control: 0,
    greenAssigned: 0,
    techAssigned: 0,
    completed: 0,
    flexibilityRate: 0
  });

  const filteredSessions = sessions.filter(s => {
    if (filterGroup && s.experimental_group !== filterGroup) return false;
    if (filterIdentity && (s.identity_type || '') !== filterIdentity) return false;
    if (filterMessage && s.message_shown !== filterMessage) return false;
    if (filterDuration && (s.duration_range || '') !== filterDuration) return false;
    return true;
  });

  useEffect(() => {
    if (state === 'granted') fetchSessions();
  }, [state]);

  async function fetchSessions() {
    try {
      const response = await adminApi.get('/sessions');
      setSessions(response.data);
      calculateStats(response.data);
      setLoading(false);
    } catch (err) {
      console.error('Error fetching sessions:', err);
      setLoading(false);
    }
  }

  function calculateStats(data: Session[]) {
    const total = data.length;
    const control = data.filter(s => s.experimental_group === 'control').length;
    const greenAssigned = data.filter(s => s.experimental_group === 'green_assigned').length;
    const techAssigned = data.filter(s => s.experimental_group === 'tech_assigned').length;
    const completed = data.filter(s => s.completed_at !== null).length;
    const answered = data.filter(s => s.completed_at !== null && s.duration_range && s.duration_range !== 'skipped').length;
    const flexible = data.filter(s => s.duration_range === '12h' || s.duration_range === '24h').length;
    const flexibilityRate = answered > 0 ? Math.round((flexible / answered) * 100) : 0;

    setStats({
      total,
      control,
      greenAssigned,
      techAssigned,
      completed,
      flexibilityRate
    });
  }

  function exportToXLSX() {
    const activeFilters: string[][] = [
      ['Filters Applied:'],
      ['Group', filterGroup || 'All'],
      ['Identity', filterIdentity || 'All'],
      ['Message Shown', filterMessage || 'All'],
      ['Duration', filterDuration || 'All'],
      ['Export Date', new Date().toLocaleString()],
      ['Total Records', String(filteredSessions.length)],
      []
    ];

    const data = filteredSessions.map(s => ({
      'Session ID': s.session_id,
      'Charge Point': s.charge_point_id,
      'Group': s.experimental_group,
      'Identity': s.identity_type || '',
      'Message Shown': s.message_shown,
      'Duration': s.duration_range || '',
      'SOC %': s.soc ?? '',
      'Battery kWh': s.battery_capacity ?? '',
      'Created': s.created_at ? new Date(s.created_at).toLocaleString() : '',
      'Completed': s.completed_at ? new Date(s.completed_at).toLocaleString() : ''
    }));

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(activeFilters);
    XLSX.utils.sheet_add_json(ws, data, { origin: `A${activeFilters.length + 1}` });
    XLSX.utils.book_append_sheet(wb, ws, 'Sessions');
    const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([buf], { type: 'application/octet-stream' });
    saveAs(blob, `ev-trial-sessions-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  function getGroupBadge(group: string) {
    const styles = {
      control: 'bg-purple-100 text-purple-800',
      green_assigned: 'bg-green-100 text-green-800',
      tech_assigned: 'bg-blue-100 text-blue-800',
      matched: 'bg-amber-100 text-amber-800',
      skipped: 'bg-gray-100 text-gray-600'
    };
    
    const labels = {
      control: 'Control',
      green_assigned: 'Green Assigned',
      tech_assigned: 'Tech Assigned',
      matched: 'Matched',
      skipped: 'Skipped survey'
    };

    return (
      <span className={`px-3 py-1 rounded-full text-xs font-semibold ${styles[group as keyof typeof styles] || 'bg-gray-100 text-gray-600'}`}>
        {labels[group as keyof typeof labels] || group}
      </span>
    );
  }

  function getDurationBadge(duration: string | null) {
    if (!duration) return <span className="text-gray-400 text-sm">Pending</span>;
    
    const styles = {
      nein: 'bg-red-100 text-red-800',
      '12h': 'bg-yellow-100 text-yellow-800',
      '24h': 'bg-green-100 text-green-800',
      skipped: 'bg-gray-100 text-gray-600'
    };

    const labels = {
      nein: 'No Flexibility',
      '12h': '12h Flexible',
      '24h': '24h Flexible',
      skipped: 'Skipped survey'
    };

    return (
      <span className={`px-3 py-1 rounded-full text-xs font-semibold ${styles[duration as keyof typeof styles] || 'bg-gray-100 text-gray-600'}`}>
        {labels[duration as keyof typeof labels] || duration}
      </span>
    );
  }

  if (state !== 'granted') {
    return (
      <div className="min-h-screen bg-gray-50 py-8 px-4">
        <div className="max-w-md mx-auto">
          <h1 className="text-4xl font-bold text-gray-900 mb-6">Admin Dashboard</h1>
          {state === 'connecting' && <p className="text-gray-500">Connecting…</p>}
          {state === 'denied' && <AdminLoginForm reason={reason} onLogin={login} />}
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <div className="inline-block animate-spin rounded-full h-12 w-12 border-4 border-gray-200 border-t-blue-500 mb-4"></div>
          <p className="text-gray-600">Loading sessions...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-4">
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <div className="mb-8">
          <div className="flex items-center justify-between mb-4">
            <h1 className="text-4xl font-bold text-gray-900">Admin Dashboard</h1>
            <div className="flex gap-3">
              <button
                onClick={exportToXLSX}
                className="px-4 py-2 bg-green-600 text-white rounded-lg font-semibold hover:bg-green-700 transition"
              >
                📥 Export XLSX
              </button>

              {deleteStep === 0 && (
                <button
                  onClick={() => setDeleteStep(1)}
                  className="px-4 py-2 bg-red-500 text-white rounded-lg font-semibold hover:bg-red-600 transition"
                >
                  🗑 Delete All
                </button>
              )}
              {deleteStep === 1 && (
                <div className="flex items-center gap-2 bg-red-50 border border-red-300 rounded-lg px-3 py-1">
                  <span className="text-red-700 text-sm font-medium">Are you sure?</span>
                  <button
                    onClick={() => setDeleteStep(2)}
                    className="px-3 py-1 bg-red-600 text-white rounded font-semibold text-sm hover:bg-red-700 transition"
                  >
                    Yes, delete
                  </button>
                  <button
                    onClick={() => setDeleteStep(0)}
                    className="px-3 py-1 bg-gray-300 text-gray-700 rounded font-semibold text-sm hover:bg-gray-400 transition"
                  >
                    Cancel
                  </button>
                </div>
              )}
              {deleteStep === 2 && (
                <div className="flex items-center gap-2 bg-red-100 border border-red-400 rounded-lg px-3 py-1">
                  <span className="text-red-800 text-sm font-bold">⚠ This cannot be undone!</span>
                  <button
                    onClick={async () => {
                      try {
                        await adminApi.delete('/sessions');
                        setDeleteStep(0);
                        fetchSessions();
                      } catch (err) {
                        console.error('Error deleting sessions:', err);
                        setDeleteStep(0);
                      }
                    }}
                    className="px-3 py-1 bg-red-700 text-white rounded font-semibold text-sm hover:bg-red-800 transition"
                  >
                    CONFIRM DELETE ALL
                  </button>
                  <button
                    onClick={() => setDeleteStep(0)}
                    className="px-3 py-1 bg-gray-300 text-gray-700 rounded font-semibold text-sm hover:bg-gray-400 transition"
                  >
                    Cancel
                  </button>
                </div>
              )}

              <button
                onClick={fetchSessions}
                className="px-4 py-2 bg-blue-500 text-white rounded-lg font-semibold hover:bg-blue-600 transition"
              >
                🔄 Refresh
              </button>
              <Link
                to="/admin/integration-monitor"
                className="px-4 py-2 bg-indigo-600 text-white rounded-lg font-semibold hover:bg-indigo-700 transition"
              >
                📡 Integration Monitor
              </Link>
              <Link
                to="/"
                className="px-4 py-2 bg-gray-200 text-gray-700 rounded-lg font-semibold hover:bg-gray-300 transition"
              >
                🏠 Home
              </Link>
            </div>
          </div>
          <p className="text-gray-600">EV Charging Trial - Session Overview</p>
        </div>

        {/* Stats Cards */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 mb-8">
          <div className="bg-white rounded-xl p-6 shadow-md border border-gray-200">
            <div className="text-gray-500 text-sm font-semibold mb-1">Total Sessions</div>
            <div className="text-3xl font-bold text-gray-900">{stats.total}</div>
          </div>

          <div className="bg-white rounded-xl p-6 shadow-md border border-gray-200">
            <div className="text-gray-500 text-sm font-semibold mb-1">Completed</div>
            <div className="text-3xl font-bold text-green-600">{stats.completed}</div>
            <div className="text-xs text-gray-500 mt-1">
              {stats.total > 0 ? Math.round((stats.completed / stats.total) * 100) : 0}% completion rate
            </div>
          </div>

          <div className="bg-white rounded-xl p-6 shadow-md border border-gray-200">
            <div className="text-gray-500 text-sm font-semibold mb-1">Flexibility Rate</div>
            <div className="text-3xl font-bold text-blue-600">{stats.flexibilityRate}%</div>
            <div className="text-xs text-gray-500 mt-1">Users choosing flexible charging</div>
          </div>

          <div className="bg-purple-50 rounded-xl p-6 shadow-md border border-purple-200">
            <div className="text-purple-700 text-sm font-semibold mb-1">Control Group</div>
            <div className="text-3xl font-bold text-purple-600">{stats.control}</div>
          </div>

          <div className="bg-green-50 rounded-xl p-6 shadow-md border border-green-200">
            <div className="text-green-700 text-sm font-semibold mb-1">Green Assigned</div>
            <div className="text-3xl font-bold text-green-600">{stats.greenAssigned}</div>
          </div>

          <div className="bg-blue-50 rounded-xl p-6 shadow-md border border-blue-200">
            <div className="text-blue-700 text-sm font-semibold mb-1">Tech Assigned</div>
            <div className="text-3xl font-bold text-blue-600">{stats.techAssigned}</div>
          </div>
        </div>

        {/* Filters */}
        <div className="bg-white rounded-xl shadow-md border border-gray-200 p-6 mb-8">
          <h2 className="text-lg font-bold text-gray-900 mb-4">Filters</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Group</label>
              <select
                value={filterGroup}
                onChange={e => setFilterGroup(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              >
                <option value="">All</option>
                <option value="control">Control</option>
                <option value="green_assigned">Green Assigned</option>
                <option value="tech_assigned">Tech Assigned</option>                  <option value="matched">Matched</option>
                  <option value="skipped">Skipped survey</option>              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Identity</label>
              <select
                value={filterIdentity}
                onChange={e => setFilterIdentity(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              >
                <option value="">All</option>
                <option value="growth">Growth</option>
                <option value="safety">Safety</option>                  <option value="random">Random</option>
                  <option value="skipped">Skipped survey</option>              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Message Shown</label>
              <select
                value={filterMessage}
                onChange={e => setFilterMessage(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              >
                <option value="">All</option>
                  <option value="promotion">Promotion</option>
                  <option value="prevention">Prevention</option>
                  <option value="green">Green (legacy)</option>
                  <option value="tech">Tech (legacy)</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Duration</label>
              <select
                value={filterDuration}
                onChange={e => setFilterDuration(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              >
                <option value="">All</option>
                <option value="nein">Nein</option>
                <option value="12h">12h</option>
                <option value="24h">24h</option>                  <option value="skipped">Skipped survey</option>              </select>
            </div>
          </div>
          <div className="mt-3 text-sm text-gray-500">
            Showing {filteredSessions.length} of {sessions.length} sessions
          </div>
        </div>

        {/* Sessions Table */}
        <div className="bg-white rounded-xl shadow-md border border-gray-200 overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-200 bg-gray-50">
            <h2 className="text-xl font-bold text-gray-900">All Sessions</h2>
          </div>
          
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                    Session ID
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                    Charger#
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                    Group
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                    Identity
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                    Message Shown
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                    Duration
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                    SOC %
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                    Battery kWh
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                    Created
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {filteredSessions.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-6 py-8 text-center text-gray-500">
                      No sessions match the current filters.
                    </td>
                  </tr>
                ) : (
                  filteredSessions.map((session) => (
                    <tr key={session.session_id} className="hover:bg-gray-50 transition">
                      <td className="px-6 py-4 whitespace-nowrap">
                        <code className="text-xs bg-gray-100 px-2 py-1 rounded font-mono">
                          {session.session_id.substring(0, 8)}...
                        </code>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium">
                        {session.charge_point_id ? (
                          <span className="px-2 py-1 rounded bg-indigo-100 text-indigo-800 font-semibold">
                            {session.charge_point_id.replace(/^charger-/, '#')}
                          </span>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        {getGroupBadge(session.experimental_group)}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        {session.identity_type ? (
                          <span className="px-2 py-1 rounded text-xs font-medium bg-gray-100 text-gray-700">
                            {session.identity_type === 'growth' ? '↗ Growth' : session.identity_type === 'safety' ? '🛡 Safety' : session.identity_type}
                          </span>
                        ) : (
                          <span className="text-gray-400 text-sm">N/A</span>
                        )}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        {session.message_shown ? (
                          <span className={`px-2 py-1 rounded text-xs font-medium ${
                            session.message_shown === 'promotion' || session.message_shown === 'green'
                              ? 'bg-green-100 text-green-700' 
                              : 'bg-blue-100 text-blue-700'
                          }`}>
                            {({ promotion: '☀️ Promotion', prevention: '🛡️ Prevention', green: '🌿 Green', tech: '⚙️ Tech' } as Record<string, string>)[session.message_shown] || session.message_shown}
                          </span>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        {getDurationBadge(session.duration_range)}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-700">
                        {session.soc != null ? `${session.soc}%` : <span className="text-gray-400">—</span>}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-700">
                        {session.battery_capacity != null ? `${session.battery_capacity} kWh` : <span className="text-gray-400">—</span>}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-600">
                        {new Date(session.created_at).toLocaleString()}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        {session.completed_at ? (
                          <span className="px-3 py-1 bg-green-100 text-green-800 rounded-full text-xs font-semibold">
                            ✓ Completed
                          </span>
                        ) : (
                          <span className="px-3 py-1 bg-yellow-100 text-yellow-800 rounded-full text-xs font-semibold">
                            ⏳ In Progress
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
