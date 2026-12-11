import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';

export default function QRHandler() {
  const { chargePointId } = useParams();
  const navigate = useNavigate();
  const [error, setError] = useState('');

  useEffect(() => {
    const cpId = chargePointId || 'charger-1';

    // Extract charger number (1-4) from chargePointId format "charger-N"
    const chargerMatch = cpId.match(/^charger-(\d+)$/);
    const chargerNumber = chargerMatch ? parseInt(chargerMatch[1], 10) : null;

    if (chargerNumber !== null && (chargerNumber < 1 || chargerNumber > 4)) {
      setError('Invalid charger number. It must be between 1 and 4.');
      return;
    }

    // Store charger info and redirect to the initial screen
    sessionStorage.setItem('chargePointId', cpId);
    if (chargerNumber !== null) {
      sessionStorage.setItem('chargerNumber', String(chargerNumber));
    }
    // Legacy /qr/charger-N route only ever existed for the original 'plb' site.
    sessionStorage.setItem('site', 'plb');
    sessionStorage.removeItem('hotelName');
    // Real survey start timestamp (moment of the scan), distinct from when the decision/payment is confirmed.
    sessionStorage.setItem('qrScannedAt', new Date().toISOString());

    navigate('/');
  }, [chargePointId, navigate]);

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="text-center">
          <div className="text-6xl mb-4">❌</div>
          <h1 className="text-2xl font-bold text-gray-900 mb-2">Error</h1>
          <p className="text-gray-600 mb-6">{error}</p>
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