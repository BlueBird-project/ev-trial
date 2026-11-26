import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { API_URL } from '../lib/api';

// Charger Management (petición Eduardo/Jorit 26/11/2026): resuelve /bluebird/:chargerHash contra
// el backend (ruta pública, sin login) y reutiliza EXACTAMENTE el mismo mecanismo de arranque de
// sesión que /qr/charger-N (QRHandler.tsx) — mismas claves de sessionStorage, mismo punto de
// entrada ('/') — para no duplicar ni modificar el resto del flujo de encuesta/pago existente.
//
// IMPORTANTE (hallazgo 26/11/2026): el hash del QR (`chargerHash`) es SOLO un identificador
// público de resolución — viaja a `chargePointId`/`trial_sessions.charge_point_id` como una
// etiqueta de origen de sesión (auditoría/histórico), pero la correlación OCPP real
// (ocpp-consumer/src/correlation.js) NUNCA lo lee: usa exclusivamente `chargerNumber`
// (= connector_number). No confundir este hash con ningún identificador técnico OCPP.
interface ConnectorOption {
  connectorNumber: number;
  label: string | null;
}

interface ChargerPublicInfo {
  chargerName: string;
  hotelName: string;
  connectors: ConnectorOption[];
}

export default function BluebirdChargerPage() {
  const { chargerHash } = useParams();
  const navigate = useNavigate();
  const [info, setInfo] = useState<ChargerPublicInfo | null>(null);
  const [error, setError] = useState<'not_found' | 'inactive' | 'network' | ''>('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await axios.get(`${API_URL}/chargers/public/${chargerHash}`);
        if (cancelled) return;
        setInfo(res.data);
        // Si solo hay un conector activo, continuar automáticamente (mismo comportamiento que
        // escanear un QR de charger-N de siempre: sin pasos extra para el conductor).
        if (res.data.connectors.length === 1) {
          startSession(res.data.connectors[0].connectorNumber);
        }
      } catch (err: any) {
        if (cancelled) return;
        const reason = err?.response?.data?.error;
        setError(reason === 'inactive' ? 'inactive' : reason === 'not_found' ? 'not_found' : 'network');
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

  function startSession(connectorNumber: number) {
    // Mismas claves que QRHandler.tsx: el resto del flujo (GeneralInformationPage, PaymentPage,
    // etc.) las lee tal cual, sin saber ni necesitar saber que vino de un hash en vez de charger-N.
    sessionStorage.setItem('chargePointId', String(chargerHash));
    sessionStorage.setItem('chargerNumber', String(connectorNumber));
    sessionStorage.setItem('qrScannedAt', new Date().toISOString());
    navigate('/');
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <div className="inline-block animate-spin rounded-full h-16 w-16 border-4 border-gray-200 border-t-primary mb-4"></div>
          <h2 className="text-xl font-semibold text-gray-900 mb-2">Iniciando sesión...</h2>
          <p className="text-gray-600">Cargando experimento EV Charging Trial</p>
        </div>
      </div>
    );
  }

  if (error) {
    const message =
      error === 'inactive'
        ? 'Este cargador está desactivado temporalmente. Por favor, consulta en recepción o inténtalo más tarde.'
        : error === 'not_found'
        ? 'No se ha encontrado ningún cargador con este código QR.'
        : 'No se pudo contactar con el servidor. Comprueba tu conexión e inténtalo de nuevo.';
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="text-center max-w-md">
          <div className="text-6xl mb-4">❌</div>
          <h1 className="text-2xl font-bold text-gray-900 mb-2">No disponible</h1>
          <p className="text-gray-600 mb-6">{message}</p>
          <button
            onClick={() => window.location.reload()}
            className="px-6 py-3 bg-primary text-white rounded-lg font-semibold hover:bg-primary-hover transition"
          >
            Reintentar
          </button>
        </div>
      </div>
    );
  }

  // Varios conectores activos en el mismo cargador: el conductor elige el correcto (p. ej. un
  // poste con dos tomas) antes de continuar con la encuesta/pago.
  if (info && info.connectors.length > 1) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="text-center max-w-md w-full">
          <h1 className="text-2xl font-bold text-gray-900 mb-1">{info.hotelName}</h1>
          <p className="text-gray-600 mb-6">{info.chargerName} — selecciona tu conector</p>
          <div className="flex flex-col gap-3">
            {info.connectors.map((c) => (
              <button
                key={c.connectorNumber}
                onClick={() => startSession(c.connectorNumber)}
                className="px-6 py-4 bg-white border border-gray-300 rounded-lg font-semibold text-gray-800 hover:border-primary hover:bg-gray-50 transition"
              >
                {c.label || `Conector ${c.connectorNumber}`}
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
        <h2 className="text-xl font-semibold text-gray-900 mb-2">Iniciando sesión...</h2>
      </div>
    </div>
  );
}
