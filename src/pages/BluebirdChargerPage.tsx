import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { API_URL } from '../lib/api';

// Charger Management (Eduardo/Jorit request 2026-11-26): resolves /bluebird/:chargerHash against
// the backend (public route, no login) and reuses EXACTLY the same session bootstrap mechanism
// as /qr/charger-N (QRHandler.tsx) — same sessionStorage keys, same entry point
// ('/') — so as not to duplicate or modify the rest of the existing survey/payment flow.
//
// IMPORTANT (2026-11-26 finding): the QR hash (`chargerHash`) is ONLY a public resolution
// identifier — it travels as `chargePointId`/`trial_sessions.charge_point_id` as a
// session-origin label (audit/history), but the real OCPP correlation
// (ocpp-consumer/src/correlation.js) NEVER reads it: it exclusively uses `chargerNumber`
// (= connector_number). Do not confuse this hash with any technical OCPP identifier.
interface ConnectorOption {
  connectorNumber: number;
  label: string | null;
}

interface ChargerPublicInfo {
  chargerName: string;
  hotelName: string;
  site: string;
  connectors: ConnectorOption[];
}

export default function BluebirdChargerPage() {
  const { chargerHash } = useParams();
  const navigate = useNavigate();
  const [info, setInfo] = useState<ChargerPublicInfo | null>(null);
  const [error, setError] = useState<'not_found' | 'inactive' | 'no_connectors' | 'network' | ''>('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await axios.get(`${API_URL}/chargers/public/${chargerHash}`);
        if (cancelled) return;
        setInfo(res.data);
        // If there's only one active connector, continue automatically (same behaviour as
        // scanning a classic charger-N QR code: no extra steps for the driver).
        if (res.data.connectors.length === 1) {
          startSession(res.data.connectors[0].connectorNumber, res.data);
        }
      } catch (err: any) {
        if (cancelled) return;
        const reason = err?.response?.data?.error;
        setError(
          reason === 'inactive' ? 'inactive' : reason === 'no_connectors' ? 'no_connectors' : reason === 'not_found' ? 'not_found' : 'network'
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chargerHash]);

  // `charger` is passed explicitly: on auto-start, `info` state has not been committed yet.
  function startSession(connectorNumber: number, charger: ChargerPublicInfo | null = info) {
    // Same keys as QRHandler.tsx: the rest of the flow (GeneralInformationPage, PaymentPage, etc.)
    // reads them as-is, with no need to know this came from a hash instead of charger-N.
    sessionStorage.setItem('chargePointId', String(chargerHash));
    sessionStorage.setItem('chargerNumber', String(connectorNumber));
    sessionStorage.setItem('site', charger?.site || 'plb');
    if (charger?.hotelName) sessionStorage.setItem('hotelName', charger.hotelName);
    else sessionStorage.removeItem('hotelName');
    sessionStorage.setItem('qrScannedAt', new Date().toISOString());
    navigate('/');
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <div className="inline-block animate-spin rounded-full h-16 w-16 border-4 border-gray-200 border-t-primary mb-4"></div>
          <h2 className="text-xl font-semibold text-gray-900 mb-2">Starting session...</h2>
          <p className="text-gray-600">Loading EV Charging Trial experiment</p>
        </div>
      </div>
    );
  }

  if (error) {
    const message =
      error === 'inactive'
        ? 'This charger is temporarily deactivated. Please check at reception or try again later.'
        : error === 'no_connectors'
        ? 'This charger is registered but not yet connected to the charging network. Please try again later or ask at reception.'
        : error === 'not_found'
        ? 'No charger was found for this QR code.'
        : 'Could not reach the server. Check your connection and try again.';
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="text-center max-w-md">
          <div className="text-6xl mb-4">❌</div>
          <h1 className="text-2xl font-bold text-gray-900 mb-2">Not available</h1>
          <p className="text-gray-600 mb-6">{message}</p>
          <button
            onClick={() => window.location.reload()}
            className="px-6 py-3 bg-primary text-white rounded-lg font-semibold hover:bg-primary-hover transition"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  // Several active connectors on the same charger: the driver picks the right one (e.g. a post
  // with two sockets) before continuing to the survey/payment.
  if (info && info.connectors.length > 1) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="text-center max-w-md w-full">
          <h1 className="text-2xl font-bold text-gray-900 mb-1">{info.hotelName}</h1>
          <p className="text-gray-600 mb-6">{info.chargerName} — select your connector</p>
          <div className="flex flex-col gap-3">
            {info.connectors.map((c) => (
              <button
                key={c.connectorNumber}
                onClick={() => startSession(c.connectorNumber)}
                className="px-6 py-4 bg-white border border-gray-300 rounded-lg font-semibold text-gray-800 hover:border-primary hover:bg-gray-50 transition"
              >
                {c.label || `Connector ${c.connectorNumber}`}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <div className="text-center">
        <div className="inline-block animate-spin rounded-full h-16 w-16 border-4 border-gray-200 border-t-primary mb-4"></div>
        <h2 className="text-xl font-semibold text-gray-900 mb-2">Starting session...</h2>
      </div>
    </div>
  );
}
