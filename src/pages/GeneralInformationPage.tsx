import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import bluebirdLogo from '../assets/bluebird-logo-horizontal.png';
import { API_URL } from '../lib/api';
import { useLanguage } from '../lib/LanguageContext';
import { translations } from '../lib/translations';

// [NEW] GeneralInformationPage: First landing screen (Step 1 of 3) for EV Trial Design #2
// Displays BlueBird logo, welcome message in German, primary CTA (WEITER), secondary CTA (Direkt zur Zahlung),
// and external link to privacy/anonymization notice.

export default function GeneralInformationPage() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const { lang } = useLanguage();
  const t = translations.general;
  const hotelName = sessionStorage.getItem('hotelName');
  const welcome = hotelName
    ? lang === 'de'
      ? `Willkommen beim Laden: ${hotelName}.`
      : `Welcome to charging at ${hotelName}.`
    : t.welcome[lang];

  // [UPDATED] Handle primary "WEITER" button: randomize path
  // 50% → IdentityQuestionPage, 50% → MessagePage with random variant (promotion|prevention)
  async function handleWeiter() {
    const goToIdentity = Math.random() < 0.5;

    if (goToIdentity) {
      navigate('/identity');
      return;
    }

    // Direct to MessagePage with random variant
    setLoading(true);
    const variant = Math.random() < 0.5 ? 'promotion' : 'prevention';
    const chargePointId = sessionStorage.getItem('chargePointId') || 'charger-1';

    try {
      const response = await axios.post(`${API_URL}/sessions/create`, {
        chargePointId,
        identity_type: 'random'
      });

      const { sessionId, experimentalGroup, messageShown } = response.data;

      sessionStorage.setItem('sessionId', sessionId);
      sessionStorage.setItem('chargePointId', chargePointId);
      sessionStorage.setItem('experimentalGroup', experimentalGroup || '');
      sessionStorage.setItem('messageShown', messageShown || variant);
      sessionStorage.setItem('identity_type', 'random');

      navigate(`/message/${variant}/${sessionId}`);
    } catch (err) {
      console.error('Error creating session:', err);
      // Fallback: go to identity page if session creation fails
      navigate('/identity');
    } finally {
      setLoading(false);
    }
  }

  // [NEW] Handle secondary "Direkt zur Zahlung" button: create mock session and go directly to payment
  // [AMBIGUOUS] Current behavior: creates a temporary mock session stored in sessionStorage with identity_type='direkt_payment'
  // This allows skipping the experiment flow entirely and going straight to payment.
  async function handleDirectPayment() {
    try {
      const chargePointId = sessionStorage.getItem('chargePointId') || 'charger-1';
      const qrScannedAt = sessionStorage.getItem('qrScannedAt') || null;
      const chargerNumber = sessionStorage.getItem('chargerNumber');
      const site = sessionStorage.getItem('site') || 'plb';
      const response = await axios.post(`${API_URL}/sessions/direct-payment`, {
        chargePointId,
        qrScannedAt,
        chargerNumber: chargerNumber ? parseInt(chargerNumber, 10) : null,
        site
      });
      const { sessionId } = response.data;

      sessionStorage.setItem('sessionId', sessionId);
      sessionStorage.setItem('chargePointId', chargePointId);
      sessionStorage.setItem('experimentalGroup', 'skipped');
      sessionStorage.setItem('identity_type', 'skipped');
      navigate(`/payment/${sessionId}`);
    } catch (err) {
      console.error('Error creating direct payment session:', err);
      const fallbackId = `mock_${Date.now()}`;
      sessionStorage.setItem('sessionId', fallbackId);
      sessionStorage.setItem('chargePointId', 'charger-1');
      navigate(`/payment/${fallbackId}`);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 via-white to-gray-50 flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-[0_2px_8px_rgba(0,0,0,0.08)] p-8">
        
        <div className="flex justify-center mb-8">
          <img src={bluebirdLogo} alt="BlueBird" className="h-16 object-contain" />
        </div>

        <div className="text-center mb-6">
          <p className="text-xs font-semibold text-gray-500 uppercase letter-spacing-wider mb-4">
            {t.step[lang]}
          </p>
          <div className="h-0.5 w-1/3 mx-auto bg-gradient-to-r from-blue-400 to-transparent rounded-full mb-6" />
        </div>

        <div className="mb-8">
          <p className="text-gray-900 leading-relaxed text-center text-lg">
            <span className="font-semibold">{welcome}</span>
            {' '}{t.welcomeBody[lang]}
            {' '}<span className="font-medium">{t.welcomeHighlight[lang]}</span>
          </p>
        </div>

        <button
          onClick={handleWeiter}
          disabled={loading}
          className="w-full py-4 rounded-2xl font-bold text-base bg-blue-500 text-white hover:bg-blue-600 transition-colors shadow-[0_2px_8px_rgba(59,130,246,0.2)] mb-4 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading ? t.loading[lang] : t.cta[lang]}
        </button>

        <button
          onClick={handleDirectPayment}
          className="w-full text-blue-600 hover:text-blue-700 text-sm font-medium underline mb-6 py-2"
        >
          {t.directPayment[lang]}
        </button>

        <div className="text-xs text-gray-500 text-center leading-relaxed">
          <span>{t.privacyNotice[lang]} </span>
          <a
            href="https://bluebird-project.eu/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-600 hover:text-blue-700 underline font-medium"
          >
            {t.privacyLink[lang]}
          </a>
        </div>
      </div>
    </div>
  );
}
