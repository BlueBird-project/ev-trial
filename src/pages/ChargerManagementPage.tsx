import { useEffect, useState } from 'react';
import { adminApi, useAdminAccess } from '../lib/adminApi';
import { AdminLoginForm } from '../components/AdminLoginForm';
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
  siteCode: string;
  name: string;
  publicHash: string;
  publicUrl: string;
  ocppChargePointLabel: string | null;
  isActive: boolean;
  isDemo: boolean;
  archivedAt: string | null;
  connectors: ConnectorRow[];
  ocppStatus: 'draft' | 'mapped';
}

interface Hotel {
  id: string;
  name: string;
  site_code: string;
  is_demo: 0 | 1;
  charger_count: number;
}

interface ConnectorUsageEntry {
  connectorNumber: number;
  chargerId: string;
  chargerName: string;
  hotelName: string;
  siteCode: string;
}

const emptyConnectorDraft = (): ConnectorRow => ({ connectorNumber: 1, label: '' });

export default function ChargerManagementPage() {
  const { state, reason, login } = useAdminAccess();
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [chargers, setChargers] = useState<Charger[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  const [newHotelName, setNewHotelName] = useState('');
  const [newHotelSite, setNewHotelSite] = useState('plb');

  const [showNewCharger, setShowNewCharger] = useState(false);
  const [newHotelId, setNewHotelId] = useState('');
  const [newName, setNewName] = useState('');
  const [newOcppId, setNewOcppId] = useState('');
  const [newConnectors, setNewConnectors] = useState<ConnectorRow[]>([]);

  const [editName, setEditName] = useState('');
  const [editOcppId, setEditOcppId] = useState('');
  const [editConnectors, setEditConnectors] = useState<ConnectorRow[]>([]);
  const [regenConfirm, setRegenConfirm] = useState(false);
  const [hashEditing, setHashEditing] = useState(false);
  const [hashDraft, setHashDraft] = useState('');
  const [hashConfirm, setHashConfirm] = useState(false);
  const [copied, setCopied] = useState(false);

  const [connectorUsage, setConnectorUsage] = useState<ConnectorUsageEntry[]>([]);

  const [publicBaseUrl, setPublicBaseUrl] = useState('');
  const [editingBaseUrl, setEditingBaseUrl] = useState(false);
  const [baseUrlDraft, setBaseUrlDraft] = useState('');
  const [baseUrlMessage, setBaseUrlMessage] = useState('');
  const [baseUrlSaving, setBaseUrlSaving] = useState(false);

  async function loadAll() {
    try {
      const [h, c, usage] = await Promise.all([
        adminApi.get('/admin/hotels'),
        adminApi.get('/admin/chargers'),
        adminApi.get('/admin/chargers/connector-usage'),
      ]);
      setHotels(h.data.hotels || []);
      setChargers(c.data.chargers || []);
      setConnectorUsage(usage.data.inUse || []);
    } catch (err: any) {
      setMessage(`Error loading: ${err?.response?.data?.error || err.message}`);
    }
  }

  async function loadPublicBaseUrl() {
    try {
      const res = await adminApi.get('/admin/settings/public-base-url');
      setPublicBaseUrl(res.data.publicBaseUrl);
    } catch (err: any) {
      setBaseUrlMessage(`Error loading: ${err?.response?.data?.error || err.message}`);
    }
  }

  useEffect(() => {
    if (state === 'granted') {
      loadAll();
      loadPublicBaseUrl();
    }
  }, [state]);

  const selected = chargers.find((c) => c.id === selectedId) || null;

  useEffect(() => {
    if (selected) {
      setEditName(selected.name);
      setEditOcppId(selected.ocppChargePointLabel || '');
      setEditConnectors(selected.connectors.map((c) => ({ ...c })));
      setRegenConfirm(false);
      setHashEditing(false);
      setHashConfirm(false);
      setCopied(false);
    }
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function handleCreateHotel() {
    if (!newHotelName.trim()) {
      setMessage('Hotel name is required.');
      return;
    }
    try {
      await adminApi.post('/admin/hotels', { name: newHotelName.trim(), siteCode: newHotelSite.trim().toLowerCase() });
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
      setMessage(
        res.data.ocppStatus === 'draft'
          ? `Charger created as a draft (no connector assigned yet). Public URL: ${res.data.publicUrl}`
          : `Charger created. Public URL: ${res.data.publicUrl}`
      );
      setShowNewCharger(false);
      setNewName('');
      setNewOcppId('');
      setNewConnectors([]);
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

  async function handleSavePublicHash() {
    if (!selected) return;
    try {
      const res = await adminApi.put(`/admin/chargers/${selected.id}/public-hash`, {
        publicHash: hashDraft.trim().toLowerCase(),
        confirmInvalidatePrintedQr: true,
      });
      setMessage(
        res.data.unchanged
          ? 'Public identifier unchanged.'
          : `Public identifier set to ${res.data.publicHash}. QR codes printed with the previous identifier will no longer work.`
      );
      setHashEditing(false);
      setHashConfirm(false);
      await loadAll();
    } catch (err: any) {
      setHashConfirm(false);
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

  function startEditBaseUrl() {
    setBaseUrlDraft(publicBaseUrl);
    setBaseUrlMessage('');
    setEditingBaseUrl(true);
  }

  function cancelEditBaseUrl() {
    setEditingBaseUrl(false);
    setBaseUrlMessage('');
  }

  async function saveBaseUrl() {
    setBaseUrlSaving(true);
    setBaseUrlMessage('');
    try {
      const res = await adminApi.put('/admin/settings/public-base-url', { publicBaseUrl: baseUrlDraft.trim() });
      setPublicBaseUrl(res.data.publicBaseUrl);
      setEditingBaseUrl(false);
      setBaseUrlMessage(`Saved. ${res.data.note}`);
      // Every charger's publicUrl (and the QR image content) is derived from this setting on the
      // server, so refreshing the charger list immediately reflects the new URL everywhere — no
      // Docker rebuild/restart needed, and no existing hash is touched.
      await loadAll();
    } catch (err: any) {
      setBaseUrlMessage(`Error: ${err?.response?.data?.error || err.message}`);
    } finally {
      setBaseUrlSaving(false);
    }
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
        {state === 'denied' && <AdminLoginForm reason={reason} onLogin={login} />}

        {state === 'granted' && (
          <>
            <div className="bg-white rounded-xl shadow-md border border-gray-200 p-5 mb-6">
              <h2 className="text-lg font-bold text-gray-900 mb-1">⚙️ Public Base URL</h2>
              <p className="text-sm text-gray-600 mb-3">
                Used to build every charger's QR code and public link ( <code className="font-mono">{'{Public Base URL}'}/bluebird/{'{hash}'}</code> ). This is
                ONE global setting for all chargers, stored in MySQL, and takes effect immediately — no Docker rebuild or restart needed.
                Changing it does <strong>not</strong> deploy the application, configure DNS, or make a domain reachable; it only changes what
                gets printed on new/refreshed QR codes. It does not regenerate or change any existing charger's hash.
              </p>
              {!editingBaseUrl ? (
                <div className="flex items-center gap-3">
                  <code className="flex-1 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 text-sm font-mono">{publicBaseUrl || '—'}</code>
                  <button onClick={startEditBaseUrl} className="px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm font-semibold hover:bg-indigo-700">
                    Edit
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <input
                    value={baseUrlDraft}
                    onChange={(e) => setBaseUrlDraft(e.target.value)}
                    placeholder="https://laden.energiewendeinfrastruktur.de or http://localhost:5173"
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm font-mono"
                  />
                  <div className="flex gap-2">
                    <button
                      onClick={saveBaseUrl}
                      disabled={baseUrlSaving}
                      className="px-4 py-2 bg-green-600 text-white rounded-lg text-sm font-semibold hover:bg-green-700 disabled:opacity-40"
                    >
                      Save
                    </button>
                    <button onClick={cancelEditBaseUrl} className="px-4 py-2 bg-gray-200 text-gray-700 rounded-lg text-sm font-semibold hover:bg-gray-300">
                      Cancel
                    </button>
                  </div>
                </div>
              )}
              {baseUrlMessage && <p className="text-sm text-gray-700 mt-2">{baseUrlMessage}</p>}
            </div>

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
                  <input
                    value={newHotelSite}
                    onChange={(e) => setNewHotelSite(e.target.value)}
                    placeholder="site"
                    title="Site code (e.g. plb, ewh) — used in MQTT topics; connector numbers only need to be unique within a site"
                    className="w-20 border border-gray-300 rounded-lg px-2 py-2 text-sm font-mono"
                  />
                  <button onClick={handleCreateHotel} className="px-3 py-2 bg-indigo-600 text-white rounded-lg text-sm font-semibold hover:bg-indigo-700">
                    + Add
                  </button>
                </div>
                <ul className="space-y-1 text-sm">
                  {hotels.map((h) => (
                    <li key={h.id} className="flex justify-between text-gray-700">
                      <span>
                        {h.name} <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-gray-100 text-gray-600">{h.site_code}</span>
                      </span>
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
                          {h.name} ({h.site_code})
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
                      <p className="text-xs text-gray-500">
                        Connector(s) — number must match the real OCPP connector number. Leave empty to register this charger as a{' '}
                        <strong>draft</strong> (no OCPP connector yet) — it still gets a working QR code, but cannot receive automatic
                        notifications until a connector is assigned later.
                      </p>
                      {connectorUsage.length > 0 ? (
                        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                          Currently in use: {connectorUsage.map((u) => `${u.siteCode}/C${u.connectorNumber} (${u.chargerName})`).join(', ')}
                        </p>
                      ) : (
                        <p className="text-xs text-gray-400">No connector numbers are currently in use.</p>
                      )}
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
                          <button onClick={() => setNewConnectors(newConnectors.filter((_, i) => i !== idx))} className="text-red-600 text-xs px-2">
                            ✕
                          </button>
                        </div>
                      ))}
                      <button
                        onClick={() => setNewConnectors([...newConnectors, emptyConnectorDraft()])}
                        className="text-xs text-indigo-600 font-semibold"
                      >
                        + add connector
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
                        <p className="text-xs font-bold text-gray-500 uppercase mb-1">
                          {h.name} · {h.site_code}
                        </p>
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
                                <span className="flex items-center gap-1">
                                  {c.ocppStatus === 'draft' && (
                                    <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">draft</span>
                                  )}
                                  <span className={`text-xs px-2 py-0.5 rounded-full ${c.isActive ? 'bg-green-100 text-green-800' : 'bg-gray-200 text-gray-600'}`}>
                                    {c.isActive ? 'active' : 'inactive'}
                                  </span>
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
                      <p className="text-sm text-gray-500">
                        {selected.hotelName} · site <span className="font-mono">{selected.siteCode}</span>
                      </p>
                      <h2 className="text-2xl font-bold text-gray-900">{selected.name}</h2>
                    </div>
                    <div className="flex gap-2 items-center">
                      {selected.ocppStatus === 'draft' && (
                        <span
                          className="text-xs px-2 py-1 rounded-full bg-amber-100 text-amber-800 font-semibold"
                          title="No OCPP connector assigned yet. This charger has a working QR code, but cannot receive automatic notifications or real OCPP correlation until a connector is assigned."
                        >
                          draft — OCPP pending
                        </span>
                      )}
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
                        <p className="text-xs text-gray-400 mt-1">Remove all connectors to turn this charger back into a draft (no OCPP mapping).</p>
                        {connectorUsage.filter((u) => u.chargerId !== selected.id && u.siteCode === selected.siteCode).length > 0 && (
                          <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1">
                            Used by other chargers on this site:{' '}
                            {connectorUsage
                              .filter((u) => u.chargerId !== selected.id && u.siteCode === selected.siteCode)
                              .map((u) => `${u.connectorNumber} (${u.chargerName})`)
                              .join(', ')}
                          </p>
                        )}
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
                              {editConnectors.length > 0 && (
                                <button onClick={() => setEditConnectors(editConnectors.filter((_, i) => i !== idx))} className="text-red-600 text-xs px-2">
                                  ✕
                                </button>
                              )}
                            </div>
                          ))}
                          <button onClick={() => setEditConnectors([...editConnectors, emptyConnectorDraft()])} className="text-xs text-indigo-600 font-semibold">
                            + add connector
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
                        {!hashEditing ? (
                          <div className="flex items-center gap-2 mt-1">
                            <p className="font-mono text-sm">{selected.publicHash}</p>
                            <button
                              onClick={() => {
                                setHashDraft(selected.publicHash);
                                setHashConfirm(false);
                                setHashEditing(true);
                              }}
                              className="text-xs text-indigo-600 font-semibold"
                            >
                              Edit
                            </button>
                          </div>
                        ) : (
                          <div className="mt-1 space-y-2">
                            <input
                              value={hashDraft}
                              onChange={(e) => {
                                setHashDraft(e.target.value);
                                setHashConfirm(false);
                              }}
                              placeholder="e.g. plb-c5-parking"
                              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm font-mono"
                            />
                            <p className="text-xs text-gray-500">6-32 characters: lowercase letters, digits and hyphens. Must be unique.</p>
                            {!hashConfirm ? (
                              <div className="flex gap-2">
                                <button
                                  onClick={() => setHashConfirm(true)}
                                  disabled={!hashDraft.trim() || hashDraft.trim().toLowerCase() === selected.publicHash}
                                  className="px-3 py-1 bg-indigo-600 text-white rounded text-xs font-semibold hover:bg-indigo-700 disabled:opacity-40"
                                >
                                  Save identifier…
                                </button>
                                <button onClick={() => setHashEditing(false)} className="px-3 py-1 bg-gray-200 text-gray-700 rounded text-xs font-semibold">
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 text-xs text-amber-800">
                                <p className="mb-2">
                                  Changing the identifier changes this charger's public URL and QR code. Any QR codes already printed with{' '}
                                  <span className="font-mono">{selected.publicHash}</span> will stop working. QR codes printed for{' '}
                                  <span className="font-mono">{hashDraft.trim().toLowerCase()}</span> will start working for this charger.
                                </p>
                                <div className="flex gap-2">
                                  <button onClick={handleSavePublicHash} className="px-3 py-1 bg-amber-600 text-white rounded font-semibold hover:bg-amber-700">
                                    Confirm change
                                  </button>
                                  <button onClick={() => setHashConfirm(false)} className="px-3 py-1 bg-gray-200 text-gray-700 rounded font-semibold">
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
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
                          {/* Cache-busting query param keyed on the current base URL: guarantees the preview always
                              reflects the latest Public Base URL immediately after it changes. */}
                          <img
                            src={`${API_URL}/admin/chargers/${selected.id}/qr.png?v=${encodeURIComponent(publicBaseUrl + '|' + selected.publicHash)}`}
                            alt="QR"
                            width={160}
                            height={160}
                          />
                        </div>
                        <div className="flex gap-2 mt-2">
                          <a
                            href={`${API_URL}/admin/chargers/${selected.id}/qr.png?v=${encodeURIComponent(publicBaseUrl + '|' + selected.publicHash)}`}
                            download={`${selected.publicHash}.png`}
                            className="px-3 py-1 bg-slate-700 text-white rounded text-xs font-semibold hover:bg-slate-800"
                          >
                            ⬇ Download PNG
                          </a>
                          <a
                            href={`${API_URL}/admin/chargers/${selected.id}/qr.svg?v=${encodeURIComponent(publicBaseUrl + '|' + selected.publicHash)}`}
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
          </>
        )}
      </div>
    </div>
  );
}
