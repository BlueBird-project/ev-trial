import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { adminApi, adminEventsStreamUrl, requestLocalBootstrap, loginAdmin } from '../lib/adminApi';
import AdminNav from '../components/AdminNav';
import { AdminLoginForm } from '../components/AdminLoginForm';

type Environment = 'offline' | 'ewh_sandbox' | 'local_demo' | 'local_restricted';

interface MqttBridgeStatus {
  reachable?: boolean;
  healthy?: boolean;
  connected?: boolean;
  secure?: boolean;
  subscribed?: boolean;
  host?: string;
  mode?: 'local' | 'sandbox';
  topicSubscribe?: string;
  lastEventAt?: string | null;
  lastEventType?: string | null;
  lastEventConnector?: number | null;
  lastErrorMessage?: string | null;
}

interface OcppConsumerStatus {
  reachable?: boolean;
  healthy?: boolean;
  demoControlsEnabled?: boolean;
  rabbitMqConnected?: boolean;
  consuming?: boolean;
  lastMessageAt?: string | null;
  lastErrorMessage?: string | null;
}

interface EmailNotificationsStatus {
  reachable?: boolean;
  healthy?: boolean;
  dryRun?: boolean;
  emailMode?: 'local_demo' | 'local_real_smtp_test' | 'ewh_production';
  realSmtpTestEnabled?: boolean;
  emailRecipientAllowlistSize?: number;
  smtpHost?: string | null;
  rabbitMqConnected?: boolean;
  consuming?: boolean;
  pendingContacts?: number;
  activeSessions?: number;
  issueCodeAllowlistSize?: number;
  issueTestCodesEnabled?: boolean;
  lastEventAt?: string | null;
  lastEventType?: string | null;
}

interface EmailNotificationEntry {
  transactionId: string;
  notificationType: 'session_started' | 'session_stopped' | 'session_issue';
  status: string;
  ramCleared: boolean | null;
  issueCode?: string | null;
  timestamp: string;
}

interface CorrelationLink {
  id: number;
  site?: string;
  trial_session_id: string | null;
  transaction_id: string;
  charger_number: number;
  link_status: 'suggested' | 'ambiguous' | 'confirmed' | 'rejected';
  candidate_count: number;
  confirmed_by?: string | null;
}

interface CorrelationCandidate {
  transaction_id: string;
  trial_session_id: string;
}

interface AggregatedStatus {
  environment: Environment;
  mqttBridge: MqttBridgeStatus;
  ocppConsumer: OcppConsumerStatus;
  emailNotifications: EmailNotificationsStatus;
  rabbitmq: { reachable: boolean };
  mysql: { reachable: boolean };
  demoModeAvailable: boolean;
}

interface OcppEventRow {
  id: number;
  site?: string;
  session_ocpp_id: string;
  connector_number: number | null;
  event_type: string;
  transaction_id: string;
  event_ts: string;
  issue_code: string | null;
  is_demo: 0 | 1;
}

interface UserEventRow {
  id: number;
  transaction_id: string;
  connector_session_id: string;
  payload: Record<string, unknown> | string;
  status: string;
  created_at: string;
  published_at: string | null;
}

function Badge({ color, children }: { color: string; children: React.ReactNode }) {
  return <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${color}`}>{children}</span>;
}

function boolBadge(ok: boolean | undefined, okLabel: string, badLabel: string) {
  return ok ? (
    <Badge color="bg-green-100 text-green-800">✓ {okLabel}</Badge>
  ) : (
    <Badge color="bg-red-100 text-red-800">✕ {badLabel}</Badge>
  );
}

function eventTypeBadge(type: string) {
  const styles: Record<string, string> = {
    started: 'bg-blue-100 text-blue-800',
    stopped: 'bg-gray-200 text-gray-800',
    issue: 'bg-red-100 text-red-800',
  };
  return <Badge color={styles[type] || 'bg-gray-100 text-gray-700'}>{type}</Badge>;
}

function outboxStatusBadge(status: string) {
  const styles: Record<string, string> = {
    pending: 'bg-yellow-100 text-yellow-800',
    published_local: 'bg-green-100 text-green-800',
    published_sandbox: 'bg-purple-100 text-purple-800',
    failed: 'bg-red-100 text-red-800',
  };
  return <Badge color={styles[status] || 'bg-gray-100 text-gray-700'}>{status}</Badge>;
}

function linkStatusBadge(status: string) {
  const styles: Record<string, string> = {
    suggested: 'bg-yellow-100 text-yellow-800',
    ambiguous: 'bg-orange-100 text-orange-800',
    confirmed: 'bg-green-100 text-green-800',
    rejected: 'bg-red-100 text-red-800',
  };
  return <Badge color={styles[status] || 'bg-gray-100 text-gray-700'}>{status}</Badge>;
}

function notificationStatusBadge(status: string) {
  const styles: Record<string, string> = {
    sent: 'bg-green-100 text-green-800',
    failed: 'bg-red-100 text-red-800',
    skipped_no_link: 'bg-orange-100 text-orange-800',
    skipped_no_email: 'bg-gray-200 text-gray-700',
    skipped_no_active_contact: 'bg-gray-200 text-gray-700',
    skipped_code_disabled: 'bg-yellow-100 text-yellow-800',
    no_active_mapping: 'bg-gray-200 text-gray-700',
    duplicate_ignored: 'bg-blue-100 text-blue-800',
  };
  return <Badge color={styles[status] || 'bg-gray-100 text-gray-700'}>{status}</Badge>;
}

const ENVIRONMENT_INFO: Record<Environment, { label: string; color: string; description: string }> = {
  local_demo: {
    label: '🟢 LOCAL DEMO',
    color: 'bg-green-100 text-green-800 border border-green-300',
    description: 'Local Mosquitto broker — simulations allowed, never reach EWH.',
  },
  local_restricted: {
    label: '🟡 LOCAL (demo disabled)',
    color: 'bg-yellow-100 text-yellow-800 border border-yellow-300',
    description: 'Local broker, but simulation controls are disabled in this environment.',
  },
  ewh_sandbox: {
    label: '🔵 EWH SANDBOX',
    color: 'bg-blue-100 text-blue-800 border border-blue-300',
    description: 'Real read-only connection to the EWH sandbox. No simulations or publishing.',
  },
  offline: {
    label: '⚫ OFFLINE',
    color: 'bg-gray-200 text-gray-700 border border-gray-300',
    description: 'Unable to determine the real status of mqtt-bridge.',
  },
};

function EnvironmentBanner({ environment }: { environment: Environment }) {
  const info = ENVIRONMENT_INFO[environment];
  return (
    <div className={`rounded-xl px-5 py-3 mb-6 ${info.color}`}>
      <div className="font-bold text-lg">{info.label}</div>
      <div className="text-sm opacity-90">{info.description}</div>
    </div>
  );
}

export default function IntegrationMonitorPage() {
  const [bootstrapState, setBootstrapState] = useState<'connecting' | 'granted' | 'denied'>('connecting');
  const [bootstrapReason, setBootstrapReason] = useState('');
  const [streamOpen, setStreamOpen] = useState(false);
  const [streamError, setStreamError] = useState('');
  const [status, setStatus] = useState<AggregatedStatus | null>(null);
  const [ocppEvents, setOcppEvents] = useState<OcppEventRow[]>([]);
  const [userEvents, setUserEvents] = useState<UserEventRow[]>([]);
  const [emailNotifications, setEmailNotifications] = useState<EmailNotificationEntry[]>([]);
  const [correlationLinks, setCorrelationLinks] = useState<CorrelationLink[]>([]);
  const [lastSnapshotAt, setLastSnapshotAt] = useState<string>('');

  const [demoConnector, setDemoConnector] = useState(1);
  const [demoSite, setDemoSite] = useState('plb');
  const [demoBusy, setDemoBusy] = useState(false);
  const [demoMessage, setDemoMessage] = useState('');
  const [demoIssueCode, setDemoIssueCode] = useState('TEST_CONNECTOR_FAULT');
  const [cleanupStep, setCleanupStep] = useState<0 | 1 | 2>(0);

  // Reconciliation panel (Priority 1): resolves 'skipped_no_link' without inventing associations.
  const [resolveTarget, setResolveTarget] = useState<string | null>(null);
  const [resolveCandidates, setResolveCandidates] = useState<CorrelationCandidate[]>([]);
  const [resolvePick, setResolvePick] = useState('');
  const [resolveConfirmedBy, setResolveConfirmedBy] = useState('');
  const [resolveMessage, setResolveMessage] = useState('');
  const [resolveBusy, setResolveBusy] = useState(false);
  const [smtpVerifyBusy, setSmtpVerifyBusy] = useState(false);
  const [smtpVerifyMessage, setSmtpVerifyMessage] = useState('');

  const eventSourceRef = useRef<EventSource | null>(null);

  function connectStream() {
    eventSourceRef.current?.close();
    setStreamError('');

    const es = new EventSource(adminEventsStreamUrl(), { withCredentials: true });
    eventSourceRef.current = es;

    es.addEventListener('snapshot', (ev: MessageEvent) => {
      setStreamOpen(true);
      setStreamError('');
      try {
        const data = JSON.parse(ev.data);
        setStatus(data.status);
        setOcppEvents(data.ocppEvents || []);
        setUserEvents(data.userEvents || []);
        setEmailNotifications(data.emailNotifications || []);
        setCorrelationLinks(data.correlations || []);
        setLastSnapshotAt(data.timestamp);
      } catch {
        // corrupted snapshot: ignored, the next tick will fix it
      }
    });

    es.onerror = () => {
      setStreamOpen(false);
      setStreamError('Lost live connection to the backend. Retrying automatically…');
    };
  }

  // Auto-connect when opening the page: requests the local session (without asking the user for any token)
  // and, if granted, opens the live channel. If denied, shows the reason exactly as given by the backend.
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      setBootstrapState('connecting');
      const result = await requestLocalBootstrap();
      if (cancelled) return;
      if (result.granted) {
        setBootstrapState('granted');
        connectStream();
      } else {
        setBootstrapState('denied');
        setBootstrapReason(result.reason || '');
      }
    }

    bootstrap();
    return () => {
      cancelled = true;
      eventSourceRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleLogin(username: string, password: string) {
    const result = await loginAdmin(username, password);
    if (result.ok) {
      setBootstrapState('granted');
      connectStream();
    }
    return result;
  }

  async function runDemoAction(action: () => Promise<unknown>, successMsg: string) {
    setDemoBusy(true);
    setDemoMessage('');
    try {
      await action();
      setDemoMessage(successMsg);
    } catch (err: any) {
      setDemoMessage(`Error: ${err?.response?.data?.error || err.message}`);
    } finally {
      setDemoBusy(false);
    }
  }

  // Opens the reconciliation panel for a transaction with 'skipped_no_link' status. Never
  // invents an association: only reads the conservative correlation already computed by ocpp-consumer.
  async function openResolvePanel(transactionId: string) {
    setResolveTarget(transactionId);
    setResolveMessage('');
    setResolvePick('');
    setResolveCandidates([]);
    setTimeout(() => document.getElementById('resolve-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);

    const link = correlationLinks.find((l) => l.transaction_id === transactionId);
    if (link?.link_status === 'ambiguous' || link?.link_status === 'suggested') {
      if (link.link_status === 'suggested' && link.trial_session_id) setResolvePick(link.trial_session_id);
      try {
        const r = await adminApi.get('/admin/correlations');
        setResolveCandidates((r.data.candidates || []).filter((c: CorrelationCandidate) => c.transaction_id === transactionId));
      } catch {
        setResolveMessage('Failed to load candidate surveys.');
      }
    }
  }

  async function confirmAndReconcile() {
    if (!resolveTarget) return;
    const link = correlationLinks.find((l) => l.transaction_id === resolveTarget);

    if (!link) {
      setResolveMessage('No survey candidate was ever found for this connector (e.g. the survey never reached "awaiting charge start", or had no connector number). Nothing to reconcile automatically.');
      return;
    }

    setResolveBusy(true);
    setResolveMessage('');
    try {
      if (link.link_status === 'ambiguous' || link.link_status === 'suggested') {
        if (!resolveConfirmedBy.trim()) {
          setResolveMessage('Enter your name in "Confirmed by" first.');
          return;
        }
        if (!resolvePick) {
          setResolveMessage('Select which survey matches this transaction first.');
          return;
        }
        const r = await adminApi.post(`/admin/correlations/${resolveTarget}/confirm`, {
          confirmedBy: resolveConfirmedBy.trim(),
          trialSessionId: resolvePick,
        });
        setResolveMessage(`Confirmed. Reconciliation result: ${r.data.emailReconciliation?.status || 'unknown'}`);
      } else {
        // 'suggested'/'confirmed': no ambiguity to resolve, just ask email-notifications to retry.
        const r = await adminApi.post('/admin/email-notifications/reconcile', { transactionId: resolveTarget });
        setResolveMessage(`Reconciliation result: ${r.data.status}`);
      }
    } catch (err: any) {
      setResolveMessage(`Error: ${err?.response?.data?.error || err.message}`);
    } finally {
      setResolveBusy(false);
    }
  }

  const demoAvailable = Boolean(status?.demoModeAvailable);

  async function verifySmtp() {
    setSmtpVerifyBusy(true);
    setSmtpVerifyMessage('');
    try {
      const r = await adminApi.post('/admin/email-notifications/smtp-verify');
      setSmtpVerifyMessage(r.data.ok ? '✓ SMTP connection OK (no email sent)' : `✕ ${r.data.error || 'verification failed'}`);
    } catch (err: any) {
      setSmtpVerifyMessage(`✕ ${err?.response?.data?.error || err.message}`);
    } finally {
      setSmtpVerifyBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-4">
      <div className="max-w-7xl mx-auto">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="text-4xl font-bold text-gray-900">Integration Monitor</h1>
            <p className="text-gray-600">OCPP / MQTT pipeline — mqtt-bridge → RabbitMQ → ocpp-consumer → MySQL</p>
          </div>
          <div className="flex gap-3">
            <a
              href="/qr/charger-1"
              target="_blank"
              rel="noreferrer"
              className="px-4 py-2 bg-indigo-600 text-white rounded-lg font-semibold hover:bg-indigo-700 transition"
            >
              📋 Create demo survey (C1)
            </a>
            <Link to="/admin" className="px-4 py-2 bg-gray-200 text-gray-700 rounded-lg font-semibold hover:bg-gray-300 transition">
              ← Admin Dashboard
            </Link>
          </div>
        </div>

        <AdminNav />

        {status && <EnvironmentBanner environment={status.environment} />}

        {/* Live connection status (automatic, no manual token) */}
        <div className="bg-white rounded-xl p-4 shadow-md border border-gray-200 mb-6 flex items-center gap-3">
          {bootstrapState === 'connecting' && <Badge color="bg-gray-200 text-gray-700">⏳ Connecting…</Badge>}
          {bootstrapState === 'granted' && streamOpen && <Badge color="bg-green-100 text-green-800">● Live (SSE)</Badge>}
          {bootstrapState === 'granted' && !streamOpen && <Badge color="bg-yellow-100 text-yellow-800">○ Reconnecting…</Badge>}
          {bootstrapState === 'denied' && bootstrapReason && (
            <div className="text-sm text-red-700">
              <strong>Could not connect.</strong> {bootstrapReason}
            </div>
          )}
          {streamError && <span className="text-sm text-amber-700">{streamError}</span>}
          {lastSnapshotAt && <span className="text-xs text-gray-400 ml-auto">Last snapshot: {new Date(lastSnapshotAt).toLocaleTimeString()}</span>}
        </div>

        {bootstrapState === 'denied' && <AdminLoginForm reason={bootstrapReason} onLogin={handleLogin} />}

        {bootstrapState === 'granted' && (
        <>

        {/* Service status */}
        <div className="grid grid-cols-1 md:grid-cols-5 gap-4 mb-8">
          <div className="bg-white rounded-xl p-5 shadow-md border border-gray-200">
            <div className="text-gray-500 text-xs font-semibold uppercase mb-2">MQTT Bridge</div>
            {status?.mqttBridge?.reachable === false ? (
              <Badge color="bg-red-100 text-red-800">Unreachable</Badge>
            ) : (
              <div className="space-y-1">
                <div>
                  <Badge color={status?.mqttBridge?.mode === 'sandbox' ? 'bg-purple-100 text-purple-800' : 'bg-blue-100 text-blue-800'}>
                    {status?.mqttBridge?.mode === 'sandbox' ? 'EWH Sandbox' : 'Local'}
                  </Badge>
                </div>
                <div>{boolBadge(status?.mqttBridge?.connected, 'Connected', 'Disconnected')}</div>
                <div>{boolBadge(status?.mqttBridge?.subscribed, 'Subscribed', 'Not subscribed')}</div>
                <div>{boolBadge(status?.mqttBridge?.healthy, 'Healthy process', 'Unhealthy')}</div>
                <div className="text-xs text-gray-500 pt-1">
                  Last event: {status?.mqttBridge?.lastEventAt ? new Date(status.mqttBridge.lastEventAt).toLocaleTimeString() : '—'}
                  {status?.mqttBridge?.lastEventType ? ` (${status.mqttBridge.lastEventType})` : ''}
                </div>
              </div>
            )}
          </div>

          <div className="bg-white rounded-xl p-5 shadow-md border border-gray-200">
            <div className="text-gray-500 text-xs font-semibold uppercase mb-2">RabbitMQ</div>
            {boolBadge(status?.rabbitmq?.reachable, 'Reachable', 'Unreachable')}
          </div>

          <div className="bg-white rounded-xl p-5 shadow-md border border-gray-200">
            <div className="text-gray-500 text-xs font-semibold uppercase mb-2">ocpp-consumer</div>
            {status?.ocppConsumer?.reachable === false ? (
              <Badge color="bg-red-100 text-red-800">Unreachable</Badge>
            ) : (
              <div className="space-y-1">
                <div>{boolBadge(status?.ocppConsumer?.rabbitMqConnected, 'Connected to RabbitMQ', 'Not connected')}</div>
                <div>{boolBadge(status?.ocppConsumer?.consuming, 'Consuming', 'Stopped')}</div>
                <div>{boolBadge(status?.ocppConsumer?.healthy, 'Healthy process', 'Unhealthy')}</div>
                <div className="text-xs text-gray-500 pt-1">
                  Last message: {status?.ocppConsumer?.lastMessageAt ? new Date(status.ocppConsumer.lastMessageAt).toLocaleTimeString() : '—'}
                </div>
              </div>
            )}
          </div>

          <div className="bg-white rounded-xl p-5 shadow-md border border-gray-200">
            <div className="text-gray-500 text-xs font-semibold uppercase mb-2">MySQL</div>
            {boolBadge(status?.mysql?.reachable, 'Reachable', 'Unreachable')}
          </div>

          <div className="bg-white rounded-xl p-5 shadow-md border border-gray-200">
            <div className="text-gray-500 text-xs font-semibold uppercase mb-2">Email Notifications</div>
            {status?.emailNotifications?.reachable === false ? (
              <Badge color="bg-red-100 text-red-800">Unreachable</Badge>
            ) : (
              <div className="space-y-1">
                <div>{boolBadge(status?.emailNotifications?.consuming, 'Consuming', 'Stopped')}</div>
                <div>
                  <Badge color={status?.emailNotifications?.dryRun ? 'bg-yellow-100 text-yellow-800' : 'bg-green-100 text-green-800'}>
                    {status?.emailNotifications?.dryRun ? 'Dry-run (SMTP off)' : `SMTP: ${status?.emailNotifications?.smtpHost || '?'}`}
                  </Badge>
                </div>
                <div>
                  <Badge color="bg-slate-100 text-slate-700">mode: {status?.emailNotifications?.emailMode || 'local_demo'}</Badge>
                </div>
                <div className="text-xs text-gray-500 pt-1">
                  Pending contacts: {status?.emailNotifications?.pendingContacts ?? 0} &middot; Active: {status?.emailNotifications?.activeSessions ?? 0}
                </div>
                <button
                  disabled={smtpVerifyBusy}
                  onClick={verifySmtp}
                  className="text-xs px-2 py-1 bg-slate-600 text-white rounded font-semibold hover:bg-slate-700 transition disabled:opacity-40 mt-1"
                >
                  🔌 Verify SMTP connection
                </button>
                {smtpVerifyMessage && <div className="text-xs text-gray-600 pt-1">{smtpVerifyMessage}</div>}
              </div>
            )}
          </div>
        </div>

        {/* Demo controls */}
        <div className="bg-white rounded-xl p-5 shadow-md border border-gray-200 mb-8">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-lg font-bold text-gray-900">Demo controls (local only)</h2>
            {demoAvailable ? (
              <Badge color="bg-green-100 text-green-800">Demo enabled</Badge>
            ) : (
              <Badge color="bg-red-100 text-red-800">Demo disabled</Badge>
            )}
          </div>
          {!demoAvailable && (
            <p className="text-sm text-gray-600 mb-3">
              Controls only activate when <code>mqtt-bridge</code> is in <strong>local</strong> mode (not connected to the real EWH
              sandbox) and <code>DEMO_CONTROLS_ENABLED=true</code> in <code>ocpp-consumer</code>.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-sm font-semibold text-gray-700">
              Site:
              <input
                value={demoSite}
                onChange={(e) => setDemoSite(e.target.value.trim().toLowerCase() || 'plb')}
                placeholder="plb"
                className="ml-2 w-20 border border-gray-300 rounded-lg px-2 py-1"
                disabled={!demoAvailable}
              />
            </label>
            <label className="text-sm font-semibold text-gray-700">
              Connector:
              <select
                value={demoConnector}
                onChange={(e) => setDemoConnector(Number(e.target.value))}
                className="ml-2 border border-gray-300 rounded-lg px-2 py-1"
                disabled={!demoAvailable}
              >
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    C{n}
                  </option>
                ))}
              </select>
            </label>

            <button
              disabled={!demoAvailable || demoBusy}
              onClick={() =>
                runDemoAction(
                  () => adminApi.post('/admin/demo/simulate', { site: demoSite, connector: demoConnector, eventType: 'started' }),
                  `started simulated on ${demoSite}/C${demoConnector}`
                )
              }
              className="px-4 py-2 bg-blue-600 text-white rounded-lg font-semibold hover:bg-blue-700 transition disabled:opacity-40"
            >
              ▶ Simulate started
            </button>
            <button
              disabled={!demoAvailable || demoBusy}
              onClick={() =>
                runDemoAction(
                  () => adminApi.post('/admin/demo/simulate', { site: demoSite, connector: demoConnector, eventType: 'issue', issueCode: demoIssueCode }),
                  `issue (${demoIssueCode}) simulated on ${demoSite}/C${demoConnector}`
                )
              }
              className="px-4 py-2 bg-red-500 text-white rounded-lg font-semibold hover:bg-red-600 transition disabled:opacity-40"
            >
              ⚠ Simulate issue
            </button>
            <input
              value={demoIssueCode}
              onChange={(e) => setDemoIssueCode(e.target.value)}
              disabled={!demoAvailable}
              title="Issue code (requires ISSUE_TEST_CODES_ENABLED or allowlist to trigger an email)"
              className="border border-gray-300 rounded-lg px-2 py-1 text-xs w-44"
            />
            <button
              disabled={!demoAvailable || demoBusy}
              onClick={() =>
                runDemoAction(
                  () => adminApi.post('/admin/demo/simulate', { site: demoSite, connector: demoConnector, eventType: 'stopped' }),
                  `stopped simulated on ${demoSite}/C${demoConnector}`
                )
              }
              className="px-4 py-2 bg-gray-600 text-white rounded-lg font-semibold hover:bg-gray-700 transition disabled:opacity-40"
            >
              ■ Simulate stopped
            </button>
            <button
              disabled={!demoAvailable || demoBusy}
              onClick={() =>
                runDemoAction(
                  () => adminApi.post('/admin/demo/simulate', { site: demoSite, connector: demoConnector, repeat: true }),
                  `Last event repeated on C${demoConnector} (should be discarded as a duplicate)`
                )
              }
              className="px-4 py-2 bg-purple-600 text-white rounded-lg font-semibold hover:bg-purple-700 transition disabled:opacity-40"
            >
              ⟲ Repeat last (idempotency)
            </button>
            <button
              disabled={!demoAvailable || demoBusy}
              onClick={() => runDemoAction(() => adminApi.post('/admin/user-events/publish-pending'), 'Pending user_events published locally')}
              className="px-4 py-2 bg-green-600 text-white rounded-lg font-semibold hover:bg-green-700 transition disabled:opacity-40"
            >
              📤 Publish pending user_events
            </button>

            <div className="ml-auto flex items-center gap-2">
              {cleanupStep === 0 && (
                <button
                  disabled={!demoAvailable}
                  onClick={() => setCleanupStep(1)}
                  className="px-4 py-2 bg-orange-100 text-orange-800 rounded-lg font-semibold hover:bg-orange-200 transition disabled:opacity-40"
                >
                  🧹 Clean up demo data
                </button>
              )}
              {cleanupStep === 1 && (
                <div className="flex items-center gap-2 bg-orange-50 border border-orange-300 rounded-lg px-3 py-1">
                  <span className="text-orange-700 text-sm">Delete only rows marked is_demo?</span>
                  <button onClick={() => setCleanupStep(2)} className="px-3 py-1 bg-orange-600 text-white rounded font-semibold text-sm">
                    Yes
                  </button>
                  <button onClick={() => setCleanupStep(0)} className="px-3 py-1 bg-gray-300 rounded font-semibold text-sm">
                    Cancel
                  </button>
                </div>
              )}
              {cleanupStep === 2 && (
                <button
                  onClick={async () => {
                    await runDemoAction(() => adminApi.post('/admin/demo/cleanup', { confirm: true }), 'Demo data deleted.');
                    setCleanupStep(0);
                  }}
                  className="px-3 py-1 bg-orange-700 text-white rounded font-semibold text-sm"
                >
                  CONFIRM CLEANUP
                </button>
              )}
            </div>
          </div>
          {demoMessage && <p className="text-sm text-gray-700 mt-3">{demoMessage}</p>}
        </div>

        {/* OCPP event timeline */}
        <div className="bg-white rounded-xl shadow-md border border-gray-200 mb-8 overflow-x-auto">
          <h2 className="text-lg font-bold text-gray-900 px-5 pt-5 pb-2">OCPP Event Timeline</h2>
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-xs uppercase">
              <tr>
                <th className="px-4 py-2 text-left">Timestamp</th>
                <th className="px-4 py-2 text-left">Connector</th>
                <th className="px-4 py-2 text-left">Transaction ID</th>
                <th className="px-4 py-2 text-left">Type</th>
                <th className="px-4 py-2 text-left">Issue Code</th>
                <th className="px-4 py-2 text-left">Source</th>
              </tr>
            </thead>
            <tbody>
              {ocppEvents.map((e) => (
                <tr key={e.id} className="border-t border-gray-100">
                  <td className="px-4 py-2">{new Date(e.event_ts).toLocaleString()}</td>
                  <td className="px-4 py-2">{e.site ? `${e.site}/` : ''}C{e.connector_number ?? '?'}</td>
                  <td className="px-4 py-2 font-mono">{e.transaction_id}</td>
                  <td className="px-4 py-2">{eventTypeBadge(e.event_type)}</td>
                  <td className="px-4 py-2 font-mono text-xs text-gray-600">{e.issue_code || '—'}</td>
                  <td className="px-4 py-2">
                    {Number(e.is_demo) ? (
                      <Badge color="bg-indigo-100 text-indigo-800">Local demo</Badge>
                    ) : (
                      <Badge color="bg-teal-100 text-teal-800">EWH / live</Badge>
                    )}
                  </td>
                </tr>
              ))}
              {ocppEvents.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-gray-400">
                    No events yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Correlations: every association must be confirmed manually before a user_event is generated */}
        <div className="bg-white rounded-xl shadow-md border border-gray-200 mb-8 overflow-x-auto">
          <h2 className="text-lg font-bold text-gray-900 px-5 pt-5 pb-2">Survey ↔ charging session correlations</h2>
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-xs uppercase">
              <tr>
                <th className="px-4 py-2 text-left">Transaction ID</th>
                <th className="px-4 py-2 text-left">Site / Connector</th>
                <th className="px-4 py-2 text-left">Suggested survey</th>
                <th className="px-4 py-2 text-left">Candidates</th>
                <th className="px-4 py-2 text-left">Status</th>
                <th className="px-4 py-2 text-left">Action</th>
              </tr>
            </thead>
            <tbody>
              {correlationLinks.map((l) => (
                <tr key={l.id} className="border-t border-gray-100">
                  <td className="px-4 py-2 font-mono">{l.transaction_id}</td>
                  <td className="px-4 py-2">{l.site ? `${l.site}/` : ''}C{l.charger_number}</td>
                  <td className="px-4 py-2 font-mono text-xs">{l.trial_session_id || '—'}</td>
                  <td className="px-4 py-2">{l.candidate_count}</td>
                  <td className="px-4 py-2">
                    {linkStatusBadge(l.link_status)}
                    {l.confirmed_by && <span className="ml-2 text-xs text-gray-500">by {l.confirmed_by}</span>}
                  </td>
                  <td className="px-4 py-2">
                    {(l.link_status === 'suggested' || l.link_status === 'ambiguous') && (
                      <button
                        onClick={() => openResolvePanel(l.transaction_id)}
                        className="px-3 py-1 bg-amber-600 text-white rounded text-xs font-semibold hover:bg-amber-700 transition"
                      >
                        Review & confirm
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {correlationLinks.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-gray-400">
                    No correlations yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* user_events */}
        <div className="bg-white rounded-xl shadow-md border border-gray-200 mb-8 overflow-x-auto">
          <h2 className="text-lg font-bold text-gray-900 px-5 pt-5 pb-2">user_events (outbox)</h2>
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-xs uppercase">
              <tr>
                <th className="px-4 py-2 text-left">Transaction ID</th>
                <th className="px-4 py-2 text-left">Payload (no personal data)</th>
                <th className="px-4 py-2 text-left">Status</th>
                <th className="px-4 py-2 text-left">Published</th>
              </tr>
            </thead>
            <tbody>
              {userEvents.map((ue) => (
                <tr key={ue.id} className="border-t border-gray-100 align-top">
                  <td className="px-4 py-2 font-mono">{ue.transaction_id}</td>
                  <td className="px-4 py-2">
                    <pre className="text-xs bg-gray-50 rounded p-2 max-w-md overflow-x-auto">
                      {JSON.stringify(typeof ue.payload === 'string' ? JSON.parse(ue.payload) : ue.payload, null, 2)}
                    </pre>
                  </td>
                  <td className="px-4 py-2">{outboxStatusBadge(ue.status)}</td>
                  <td className="px-4 py-2 text-xs text-gray-500">{ue.published_at ? new Date(ue.published_at).toLocaleString() : 'Pending'}</td>
                </tr>
              ))}
              {userEvents.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-gray-400">
                    No user_events yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Email Notifications: metadata only, addresses are NEVER shown (RAM-only, see docs) */}
        <div className="bg-white rounded-xl shadow-md border border-gray-200 mb-8 overflow-x-auto">
          <h2 className="text-lg font-bold text-gray-900 px-5 pt-5 pb-2">Email Notifications</h2>
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-xs uppercase">
              <tr>
                <th className="px-4 py-2 text-left">Transaction ID</th>
                <th className="px-4 py-2 text-left">Notification Type</th>
                <th className="px-4 py-2 text-left">Issue Code</th>
                <th className="px-4 py-2 text-left">Status</th>
                <th className="px-4 py-2 text-left">RAM cleared</th>
                <th className="px-4 py-2 text-left">Timestamp</th>
                <th className="px-4 py-2 text-left">Action</th>
              </tr>
            </thead>
            <tbody>
              {emailNotifications.map((n, idx) => (
                <tr key={`${n.transactionId}-${n.timestamp}-${idx}`} className="border-t border-gray-100">
                  <td className="px-4 py-2 font-mono">{n.transactionId}</td>
                  <td className="px-4 py-2">{n.notificationType}</td>
                  <td className="px-4 py-2 font-mono text-xs text-gray-600">{n.issueCode || '—'}</td>
                  <td className="px-4 py-2">{notificationStatusBadge(n.status)}</td>
                  <td className="px-4 py-2 text-xs text-gray-500">{n.ramCleared === null ? '—' : n.ramCleared ? '✓ cleared' : '○ kept'}</td>
                  <td className="px-4 py-2 text-xs text-gray-500">{new Date(n.timestamp).toLocaleTimeString()}</td>
                  <td className="px-4 py-2">
                    {n.status === 'skipped_no_link' && (
                      <button
                        onClick={() => openResolvePanel(n.transactionId)}
                        className="px-3 py-1 bg-amber-600 text-white rounded text-xs font-semibold hover:bg-amber-700 transition"
                      >
                        Resolve
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {emailNotifications.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-gray-400">
                    No email notification activity yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          {resolveTarget && (
            <div id="resolve-panel" className="m-5 p-4 bg-amber-50 border border-amber-300 rounded-lg">
              <div className="flex items-center justify-between mb-2">
                <h3 className="font-semibold text-amber-900">
                  Resolve correlation for transaction <span className="font-mono">{resolveTarget}</span>
                </h3>
                <button onClick={() => setResolveTarget(null)} className="text-amber-700 text-sm font-semibold">
                  ✕ Close
                </button>
              </div>
              {(() => {
                const link = correlationLinks.find((l) => l.transaction_id === resolveTarget);
                if (!link) {
                  return (
                    <p className="text-sm text-amber-800">
                      No survey candidate was ever found for this transaction's connector (
                      <code>charging_session_links</code> has no row). This usually means the survey never reached
                      "awaiting charge start" for that connector, or its connector number was never set. Nothing can
                      be reconciled automatically — check the survey's data instead of forcing a link here.
                    </p>
                  );
                }
                return (
                  <div className="space-y-3">
                    <p className="text-sm text-amber-800">
                      Correlation status: {linkStatusBadge(link.link_status)} (connector C{link.charger_number}, {link.candidate_count}{' '}
                      candidate survey(s) found at the time 'started' arrived)
                    </p>
                    {(link.link_status === 'ambiguous' || link.link_status === 'suggested') && (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          placeholder="Confirmed by (your name)"
                          value={resolveConfirmedBy}
                          onChange={(e) => setResolveConfirmedBy(e.target.value)}
                          className="border border-gray-300 rounded-lg px-3 py-1 text-sm"
                        />
                        <select
                          value={resolvePick}
                          onChange={(e) => setResolvePick(e.target.value)}
                          className="border border-gray-300 rounded px-2 py-1 text-xs"
                        >
                          <option value="">-- choose matching survey --</option>
                          {resolveCandidates.map((c) => (
                            <option key={c.trial_session_id} value={c.trial_session_id}>
                              {c.trial_session_id}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <button
                      disabled={resolveBusy}
                      onClick={confirmAndReconcile}
                      className="px-4 py-2 bg-amber-700 text-white rounded-lg font-semibold hover:bg-amber-800 transition disabled:opacity-40"
                    >
                      {link.link_status === 'ambiguous' || link.link_status === 'suggested' ? 'Confirm association' : 'Retry sending pending Welcome'}
                    </button>
                  </div>
                );
              })()}
              {resolveMessage && <p className="text-sm text-amber-900 mt-3">{resolveMessage}</p>}
            </div>
          )}
        </div>
        </>
        )}
      </div>
    </div>
  );
}
