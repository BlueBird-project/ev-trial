import { useParams } from 'react-router-dom';
import { useEffect } from 'react';
import { useLanguage } from '../lib/LanguageContext';
import { translations } from '../lib/translations';

export default function ChargingSuccessPage() {
  const { sessionId } = useParams();
  const { lang } = useLanguage();
  const t = translations.success;

  useEffect(() => {
    // Ensure session is cleared so next QR scan starts fresh
    sessionStorage.clear();
  }, []);

  return (
    <div className="min-h-screen bg-gradient-to-br from-green-50 to-emerald-100 flex items-center justify-center p-6">
      <div className="bg-white rounded-lg shadow-xl p-8 max-w-md w-full text-center">
        <div className="text-7xl mb-6 animate-bounce">✓</div>
        
        <h1 className="text-4xl font-bold text-green-600 mb-3">{t.title[lang]}</h1>
        <p className="text-gray-600 mb-8 text-lg">{t.subtitle[lang]}</p>

        <div className="bg-green-50 rounded-lg p-4 mb-8 border-l-4 border-green-500">
          <p className="text-sm text-gray-600 mb-2">{t.sessionLabel[lang]}</p>
          <code className="text-gray-900 font-mono text-sm break-all block">{sessionId}</code>
        </div>

        <div className="bg-blue-50 rounded-lg p-4 mb-8 border-l-4 border-blue-500">
          <p className="text-sm text-gray-600 mb-2">{t.statusLabel[lang]}</p>
          <p className="text-gray-900 font-semibold">{t.statusValue[lang]}</p>
        </div>
      </div>
    </div>
  );
}
