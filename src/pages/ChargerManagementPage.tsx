import { useEffect, useState } from 'react';
import { adminApi, useAdminAccess } from '../lib/adminApi';
import AdminNav from '../components/AdminNav';
import { API_URL } from '../lib/api';

interface ConnectorRow {
  connectorNumber: number;
  label: string | null;
  isActive?: boolean;
}

interface Charger {
  id: string;
  hotelId: string;
  hotelName: string;
  name: string;
  publicHash: string;
  publicUrl: string;
  ocppChargePointLabel: string | null;
  isActive: boolean;
  isDemo: boolean;
  archivedAt: string | null;
  connectors: ConnectorRow[];
}

interface Hotel {
  id: string;
  name: string;
  is_demo: 0 | 1;
  charger_count: number;
}

const emptyConnectorDraft = (): ConnectorRow => ({ connectorNumber: 1, label: '' });

export default function ChargerManagementPage() {
  const { state } = useAdminAccess();
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [chargers, setChargers] = useState<Charger[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  const [newHotelName, setNewHotelName] = useState('');

  const [showNewCharger, setShowNewCharger] = useState(false);
  const [newHotelId, setNewHotelId] = useState('');
  const [newName, setNewName] = useState('');
  const [newOcppId, setNewOcppId] = useState('');
  const [newConnectors, setNewConnectors] = useState<ConnectorRow[]>([emptyConnectorDraft()]);

  const [editName, setEditName] = useState('');
  const [editOcppId, setEditOcppId] = useState('');
  const [editConnectors, setEditConnectors] = useState<ConnectorRow[]>([]);
  const [regenConfirm, setRegenConfirm] = useState(false);
  const [copied, setCopied] = useState(false);

  async function loadAll() {
    try {
      const [h, c] = await Promise.all([adminApi.get('/admin/hotels'), adminApi.get('/admin/chargers')]);
      setHotels(h.data.hotels || []);
      setChargers(c.data.chargers || []);
    } catch (err: any) {
      setMessage(`Error loading: ${err?.response?.data?.error || err.message}`);
    }
  }

  useEffect(() => {
    if (state === 'granted') loadAll();
  }, [state]);

  const selected = chargers.find((c) => c.id === selectedId) || null;

  useEffect(() => {
    if (selected) {
      setEditName(selected.name);
      setEditOcppId(selected.ocppChargePointLabel || '');
      setEditConnectors(selected.connectors.map((c) => ({ ...c })));
      setRegenConfirm(false);
      setCopied(false);
    }
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function handleCreateHotel() {
    if (!newHotelName.trim()) {
      setMessage('Hotel name is required.');
      return;
    }
    try {
      await adminApi.post('/admin/hotels', { name: newHotelName.trim() });
      setNewHotelName('');
      setMessage('Hotel created.');
      await loadAll();
    } catch (err: any) {
      setMessage(`Error: ${err?.response?.data?.error || err.message}`);
    }
  }

  async function handleCreateCharger() {
    if (!newHotelId || !newName.trim()) {
      setMessage('Hotel and charger name are required.');
      return;
    }
    try {
      const res = await adminApi.post('/admin/chargers', {
        hotelId: newHotelId,
        name: newName.trim(),
        ocppChargePointLabel: newOcppId.trim() || undefined,
        connectors: newConnectors.map((c) => ({ connectorNumber: c.connectorNumber, label: c.label || undefined })),
      });
      setMessage(`Charger created. Public URL: ${res.data.publicUrl}`);
      setShowNewCharger(false);
      setNewName('');
      setNewOcppId('');
      setNewConnectors([emptyConnectorDraft()]);
      await loadAll();
      setSelectedId(res.data.id);
    } catch (err: any) {
      setMessage(`Error: ${err?.response?.data?.error || err.message}`);
    }
  }

  async function handleSaveCharger() {
    if (!selected) return;
    try {
      await adminApi.put(`/admin/chargers/${selected.id}`, {
        name: editName.trim(),
        ocppChargePointLabel: editOcppId.trim() || undefined,
        connectors: editConnectors.map((c) => ({ connectorNumber: c.connectorNumber, label: c.label || undefined, isActive: c.isActive !== false })),
      });
      setMessage('Charger saved.');
      await loadAll();
    } catch (err: any) {
      setMessage(`Error: ${err?.response?.data?.error || err.message}`);
    }
  }

  async function toggleActive(charger: Charger) {
    try {
      await adminApi.post(`/admin/chargers/${charger.id}/toggle-active`, { isActive: !charger.isActive });
      await loadAll();
    } catch (err: any) {
      setMessage(`Error: ${err?.response?.data?.error || err.message}`);
    }
  }

  async function handleRegenerateHash() {
    if (!selected) return;
    try {
      const res = await adminApi.post(`/admin/chargers/${selected.id}/regenerate-hash`);
      setMessage(`New public hash generated: ${res.data.publicHash}. Previously printed QR codes will no longer work.`);
      setRegenConfirm(false);
      await loadAll();
    } catch (err: any) {
      setMessage(`Error: ${err?.response?.data?.error || err.message}`);
    }
  }

  async function handleArchive(charger: Charger) {
    try {
      await adminApi.post(`/admin/chargers/${charger.id}/archive`);
      setMessage('Charger archived (preserved for history, hidden from the active list).');
      setSelectedId(null);
      await loadAll();
    } catch (err: any) {
      setMessage(`Error: ${err?.response?.data?.error || err.message}`);
    }
  }

  function copyUrl() {
    if (!selected) return;
    navigator.clipboard.writeText(selected.publicUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  const chargersByHotel = new Map<string, Charger[]>();
  for (const c of chargers) {
    const list = chargersByHotel.get(c.hotelId) || [];
    list.push(c);
    chargersByHotel.set(c.hotelId, list);
  }

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-4">
      <div className="max-w-7xl mx-auto">
        <div className="mb-6">
          <h1 className="text-4xl font-bold text-gray-900">Charger Management</h1>
          <p className="text-gray-600">
            Create hotels/sites and chargers, generate unique public QR identifiers, and control which chargers are active — all without
            touching code or rebuilding Docker.
          </p>
        </div>
        <AdminNav />

        {state === 'connecting' && <p className="text-gray-500">Connecting…</p>}
        {state === 'denied' && <p className="text-red-700">Access not granted.</p>}

        {state === 'granted' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-1 space-y-6">
              <div className="bg-white rounded-xl shadow-md border border-gray-200 p-5">
                <h2 className="text-lg font-bold text-gray-900 mb-3">Hotels / Sites</h2>
                <div className="flex gap-2 mb-4">
                  <input
                    value={newHotelName}
                    onChange={(e) => setNewHotelName(e.target.value)}
                    placeholder="New hotel name"
                    className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm"
                  />
                  <button onClick={handleCreateHotel} className="px-3 py-2 bg-indigo-600 text-white rounded-lg text-sm font-semibold hover:bg-indigo-700">
                    + Add
                  </button>
                </div>
                <ul className="space-y-1 text-sm">
                  {hotels.map((h) => (
                    <li key={h.id} className="flex justify-between text-gray-700">
                      <span>{h.name}</span>
                      <span className="text-gray-400">{h.charger_count} charger(s)</span>
                    </li>
                  ))}
                  {hotels.length === 0 && <li className="text-gray-400">No hotels yet.</li>}
                </ul>
              </div>

              <div className="bg-white rounded-xl shadow-md border border-gray-200 p-5">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-lg font-bold text-gray-900">Chargers</h2>
                  <button
                    onClick={() => setShowNewCharger((v) => !v)}
                    className="px-3 py-1 bg-indigo-600 text-white rounded text-sm font-semibold hover:bg-indigo-700"
                  >
                    {showNewCharger ? 'Cancel' : '+ New charger'}
                  </button>
                </div>

                {showNewCharger && (
                  <div className="border border-gray-200 rounded-lg p-3 mb-4 space-y-2">
                    <select value={newHotelId} onChange={(e) => setNewHotelId(e.target.value)} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm">
                      <option value="">-- choose hotel --</option>
                      {hotels.map((h) => (
                        <option key={h.id} value={h.id}>
                          {h.name}
                        </option>
                      ))}
                    </select>
                    <input
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder="Charger name (e.g. Charger 5 — Parking North)"
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                    />
                    <input
                      value={newOcppId}
                      onChange={(e) => setNewOcppId(e.target.value)}
                      placeholder="OCPP note (free text, NOT used for correlation — see Charger Management docs)"
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                    />
                    <div className="space-y-1">
                      <p className="text-xs text-gray-500">Connector(s) — number must match the real OCPP connector number:</p>
                      {newConnectors.map((conn, idx) => (
                        <div key={idx} className="flex gap-2">
                          <input
                            type="number"
                            min={1}
                            value={conn.connectorNumber}
                            onChange={(e) => {
                              const v = [...newConnectors];
                              v[idx] = { ...v[idx], connectorNumber: Number(e.target.value) };
                              setNewConnectors(v);
                            }}
                            className="w-20 border border-gray-300 rounded-lg px-2 py-1 text-sm"
                          />
                          <input
                            value={conn.label || ''}
                            onChange={(e) => {
                              const v = [...newConnectors];
                              v[idx] = { ...v[idx], label: e.target.value };
                              setNewConnectors(v);
                            }}
                            placeholder="Label (optional)"
                            className="flex-1 border border-gray-300 rounded-lg px-2 py-1 text-sm"
                          />
                          {newConnectors.length > 1 && (
                            <button onClick={() => setNewConnectors(newConnectors.filter((_, i) => i !== idx))} className="text-red-600 text-xs px-2">
                              ✕
                            </button>
                          )}
                        </div>
                      ))}
                      <button
                        onClick={() => setNewConnectors([...newConnectors, emptyConnectorDraft()])}
                        className="text-xs text-indigo-600 font-semibold"
                      >
                        + add another connector
                      </button>
                    </div>
                    <button onClick={handleCreateCharger} className="w-full px-3 py-2 bg-green-600 text-white rounded-lg text-sm font-semibold hover:bg-green-700">
                      Create charger
                    </button>
                  </div>
                )}

                <div className="space-y-3 max-h-[480px] overflow-y-auto">
                  {hotels.map((h) => {
                    const list = chargersByHotel.get(h.id) || [];
                    if (list.length === 0) return null;
                    return (
                      <div key={h.id}>
                        <p className="text-xs font-bold text-gray-500 uppercase mb-1">{h.name}</p>
                        <ul className="space-y-1">
                          {list.map((c) => (
                            <li key={c.id}>
                              <button
                                onClick={() => setSelectedId(c.id)}
                                className={`w-full text-left px-3 py-2 rounded-lg text-sm flex items-center justify-between ${
                                  selectedId === c.id ? 'bg-indigo-50 border border-indigo-300' : 'hover:bg-gray-50 border border-transparent'
                                }`}
                              >
                                <span className="text-gray-800">{c.name}</span>
                                <span className={`text-xs px-2 py-0.5 rounded-full ${c.isActive ? 'bg-green-100 text-green-800' : 'bg-gray-200 text-gray-600'}`}>
                                  {c.isActive ? 'active' : 'inactive'}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                  {chargers.length === 0 && <p className="text-gray-400 text-sm">No chargers yet.</p>}
                </div>
              </div>
              {message && <p className="text-sm text-gray-700 bg-white rounded-lg border border-gray-200 p-3">{message}</p>}
            </div>

            <div className="lg:col-span-2">
              {!selected && (
                <div className="bg-white rounded-xl shadow-md border border-gray-200 p-8 text-center text-gray-400">
                  Select a charger on the left, or create a new one.
                </div>
              )}
              {selected && (
                <div className="bg-white rounded-xl shadow-md border border-gray-200 p-6 space-y-5">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm text-gray-500">{selected.hotelName}</p>
                      <h2 className="text-2xl font-bold text-gray-900">{selected.name}</h2>
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => toggleActive(selected)}
                        className={`px-3 py-1 rounded text-sm font-semibold ${
                          selected.isActive ? 'bg-green-100 text-green-800' : 'bg-gray-200 text-gray-700'
                        }`}
                      >
                        {selected.isActive ? '✓ Active' : 'Inactive'}
                      </button>
                      <button onClick={() => handleArchive(selected)} className="px-3 py-1 bg-red-100 text-red-700 rounded text-sm font-semibold hover:bg-red-200">
                        Archive
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="space-y-3">
                      <div>
                        <label className="text-xs font-semibold text-gray-500 uppercase">Charger name</label>
                        <input value={editName} onChange={(e) => setEditName(e.target.value)} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm mt-1" />
                      </div>
                      <div>
                        <label className="text-xs font-semibold text-gray-500 uppercase">OCPP note (not a technical identifier)</label>
                        <input
                          value={editOcppId}
                          onChange={(e) => setEditOcppId(e.target.value)}
                          placeholder="(optional, documentational)"
                          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm mt-1"
                        />
                      </div>
                      <div>
                        <label className="text-xs font-semibold text-gray-500 uppercase">Connectors</label>
                        <div className="space-y-1 mt-1">
                          {editConnectors.map((conn, idx) => (
                            <div key={idx} className="flex gap-2 items-center">
                              <input
                                type="number"
                                min={1}
                                value={conn.connectorNumber}
                                onChange={(e) => {
                                  const v = [...editConnectors];
                                  v[idx] = { ...v[idx], connectorNumber: Number(e.target.value) };
                                  setEditConnectors(v);
                                }}
                                className="w-16 border border-gray-300 rounded-lg px-2 py-1 text-sm"
                              />
                              <input
                                value={conn.label || ''}
                                onChange={(e) => {
                                  const v = [...editConnectors];
                                  v[idx] = { ...v[idx], label: e.target.value };
                                  setEditConnectors(v);
                                }}
                                placeholder="Label"
                                className="flex-1 border border-gray-300 rounded-lg px-2 py-1 text-sm"
                              />
                              {editConnectors.length > 1 && (
                                <button onClick={() => setEditConnectors(editConnectors.filter((_, i) => i !== idx))} className="text-red-600 text-xs px-2">
                                  ✕
                                </button>
                              )}
                            </div>
                          ))}
                          <button onClick={() => setEditConnectors([...editConnectors, emptyConnectorDraft()])} className="text-xs text-indigo-600 font-semibold">
                            + add another connector
                          </button>
                        </div>
                      </div>
                      <button onClick={handleSaveCharger} className="px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm font-semibold hover:bg-indigo-700">
                        Save
                      </button>
                    </div>

                    <div className="space-y-3">
                      <div>
                        <label className="text-xs font-semibold text-gray-500 uppercase">Public identifier</label>
                        <p className="font-mono text-sm mt-1">{selected.publicHash}</p>
                      </div>
                      <div>
                        <label className="text-xs font-semibold text-gray-500 uppercase">Public URL</label>
                        <div className="flex gap-2 mt-1">
                          <input readOnly value={selected.publicUrl} className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-xs font-mono bg-gray-50" />
                          <button onClick={copyUrl} className="px-3 py-2 bg-gray-700 text-white rounded-lg text-sm font-semibold hover:bg-gray-800">
                            {copied ? '✓ Copied' : 'Copy URL'}
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className="text-xs font-semibold text-gray-500 uppercase">QR preview</label>
                        <div className="mt-1 border border-gray-200 rounded-lg p-3 inline-block bg-white">
                          <img src={`${API_URL}/admin/chargers/${selected.id}/qr.png`} alt="QR" width={160} height={160} />
                        </div>
                        <div className="flex gap-2 mt-2">
                          <a
                            href={`${API_URL}/admin/chargers/${selected.id}/qr.png`}
                            download={`${selected.publicHash}.png`}
                            className="px-3 py-1 bg-slate-700 text-white rounded text-xs font-semibold hover:bg-slate-800"
                          >
                            ⬇ Download PNG
                          </a>
                          <a
                            href={`${API_URL}/admin/chargers/${selected.id}/qr.svg`}
                            download={`${selected.publicHash}.svg`}
                            className="px-3 py-1 bg-slate-700 text-white rounded text-xs font-semibold hover:bg-slate-800"
                          >
                            ⬇ Download SVG
                          </a>
                        </div>
                      </div>
                      <div className="pt-2 border-t border-gray-100">
                        {!regenConfirm ? (
                          <button onClick={() => setRegenConfirm(true)} className="text-xs text-amber-700 font-semibold">
                            ⚠ Regenerate public identifier…
                          </button>
                        ) : (
                          <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 text-xs text-amber-800">
                            <p className="mb-2">
                              This will invalidate the current QR/URL — any already-printed QR codes will stop working. This action cannot be undone.
                            </p>
                            <div className="flex gap-2">
                              <button onClick={handleRegenerateHash} className="px-3 py-1 bg-amber-600 text-white rounded font-semibold hover:bg-amber-700">
                                Confirm regenerate
                              </button>
                              <button onClick={() => setRegenConfirm(false)} className="px-3 py-1 bg-gray-200 text-gray-700 rounded font-semibold">
                                Cancel
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
