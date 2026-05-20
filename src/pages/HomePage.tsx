import { useNavigate } from 'react-router-dom';

export default function HomePage() {
  const navigate = useNavigate();

  function handleScanQR() {
    navigate('/qr/charger-1');
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-green-50 via-blue-50 to-purple-50 flex items-center justify-center px-4">
      <div className="max-w-md w-full">
        <div className="bg-white rounded-3xl shadow-2xl p-8 text-center">
          {/* Header */}
          <div className="mb-8">
            <div className="text-6xl mb-4">🔌</div>
            <h1 className="text-4xl font-bold text-gray-900 mb-2">
              EV Charging Trial
            </h1>
            <p className="text-gray-600 text-lg">
              Smart Flexibility Experiment
            </p>
            <div className="mt-2 text-sm text-gray-500">
              BlueBird Project - Pilot 7
            </div>
          </div>

          {/* QR Code */}
          <div className="bg-gradient-to-br from-gray-50 to-gray-100 rounded-2xl p-8 mb-8 border-2 border-gray-200">
            <div className="bg-white p-6 rounded-xl inline-block shadow-inner">
              <svg width="180" height="180" viewBox="0 0 200 200" className="mx-auto">
                <rect width="200" height="200" fill="white"/>
                {/* Top-left corner */}
                <rect x="10" y="10" width="50" height="50" fill="black"/>
                <rect x="20" y="20" width="30" height="30" fill="white"/>
                <rect x="25" y="25" width="20" height="20" fill="black"/>
                
                {/* Top-right corner */}
                <rect x="140" y="10" width="50" height="50" fill="black"/>
                <rect x="150" y="20" width="30" height="30" fill="white"/>
                <rect x="155" y="25" width="20" height="20" fill="black"/>
                
                {/* Bottom-left corner */}
                <rect x="10" y="140" width="50" height="50" fill="black"/>
                <rect x="20" y="150" width="30" height="30" fill="white"/>
                <rect x="25" y="155" width="20" height="20" fill="black"/>
                
                {/* Center pattern */}
                <rect x="80" y="80" width="40" height="40" fill="black"/>
                <rect x="90" y="90" width="20" height="20" fill="white"/>
                
                {/* Random data */}
                <rect x="70" y="40" width="10" height="10" fill="black"/>
                <rect x="85" y="40" width="10" height="10" fill="black"/>
                <rect x="100" y="40" width="10" height="10" fill="black"/>
                <rect x="70" y="160" width="10" height="10" fill="black"/>
                <rect x="85" y="160" width="10" height="10" fill="black"/>
                <rect x="140" y="80" width="10" height="10" fill="black"/>
                <rect x="140" y="95" width="10" height="10" fill="black"/>
                <rect x="140" y="110" width="10" height="10" fill="black"/>
                <rect x="40" y="70" width="10" height="10" fill="black"/>
                <rect x="40" y="85" width="10" height="10" fill="black"/>
                <rect x="40" y="100" width="10" height="10" fill="black"/>
              </svg>
            </div>
            <div className="mt-4">
              <p className="text-sm font-mono text-gray-600 mb-1">
                Station ID
              </p>
              <p className="text-xs font-mono bg-gray-200 inline-block px-3 py-1 rounded">
                charger-1
              </p>
            </div>
          </div>

          {/* Scan Button */}
          <button
            onClick={handleScanQR}
            className="w-full py-5 bg-gradient-to-r from-green-500 via-blue-500 to-purple-500 text-white rounded-2xl font-bold text-xl hover:from-green-600 hover:via-blue-600 hover:to-purple-600 transition transform hover:scale-105 shadow-xl flex items-center justify-center gap-3"
          >
            <span className="text-2xl">📱</span>
            Scan QR Code
          </button>

          <p className="text-xs text-gray-400 mt-6">
            Demo Mode • Click to simulate QR scan
          </p>
        </div>
      </div>
    </div>
  );
}