import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { API_URL } from '../lib/api';
import { useLanguage } from '../lib/LanguageContext';
import { translations } from '../lib/translations';

export default function PaymentPage() {
  const { sessionId: routeSessionId } = useParams();
  const sessionId = routeSessionId || sessionStorage.getItem('sessionId') || '';
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<'card' | 'apple' | 'google'>('card');
  const [errorMessage, setErrorMessage] = useState('');
  const { lang } = useLanguage();
  const t = translations.payment;

  // Captura OPCIONAL de email, EXCLUSIVAMENTE en estado de componente (RAM del navegador): nunca
  // localStorage/sessionStorage/IndexedDB, y nunca se incluye en el JSON de user_events ni en las
  // exportaciones administrativas. Se descarta en cuanto el componente se desmonta.
  const [notifyEmail, setNotifyEmail] = useState('');
  const [notifyConsent, setNotifyConsent] = useState(false);
  const [notifyEmailError, setNotifyEmailError] = useState('');
  const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  async function registerEmailNotificationIfRequested() {
    if (!notifyConsent || !notifyEmail.trim()) return;
    if (!EMAIL_REGEX.test(notifyEmail.trim())) {
      setNotifyEmailError(t.emailOptInInvalid[lang]);
      throw new Error('invalid_email');
    }
    try {
      await axios.post(`${API_URL}/sessions/${sessionId}/email-notification`, {
        email: notifyEmail.trim(),
        consent: true,
      });
    } catch {
      // Best-effort: un fallo al registrar el contacto de notificaciones nunca debe bloquear el pago.
    }
  }

  async function handleConfirmPayment() {
    if (!sessionId) {
      setErrorMessage(t.missingSession[lang]);
      return;
    }

    setLoading(true);
    setErrorMessage('');
    setNotifyEmailError('');

    try {
      await registerEmailNotificationIfRequested();
    } catch {
      setLoading(false);
      return; // email inválido: se detiene aquí para que el conductor pueda corregirlo
    }

    try {
      const chargerNumber = sessionStorage.getItem('chargerNumber');

      await axios.post(`${API_URL}/sessions/${sessionId}/payment`, {
        paymentMethod,
        status: 'completed',
        chargerNumber: chargerNumber ? parseInt(chargerNumber, 10) : null
      });

      // Clear session data so a new QR scan starts a fresh session
      sessionStorage.clear();

      // Navegar a la página de éxito después de un pequeño delay
      setTimeout(() => {
        navigate(`/charging-success/${sessionId}`);
      }, 1500);
    } catch (err: unknown) {
      console.error('Error processing payment:', err);

      if (axios.isAxiosError(err)) {
        const backendError = (err.response?.data as { error?: string } | undefined)?.error;
        setErrorMessage(backendError || err.message || 'Error processing payment');
      } else {
        setErrorMessage('Error processing payment');
      }

      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center p-6">
      <div className="max-w-md w-full bg-white rounded-lg shadow-xl overflow-hidden">
        <div className="bg-gradient-to-r from-blue-500 to-indigo-600 p-8 text-center text-white">
          <h1 className="text-3xl font-bold mb-2">{t.title[lang]}</h1>
          <p className="text-blue-100">{t.subtitle[lang]}</p>
        </div>

        <div className="p-8">
          <div className="bg-gray-50 rounded-lg p-6 mb-8">
            <div className="flex justify-between items-center mb-4">
              <span className="text-gray-600">{t.sessionId[lang]}</span>
              <code className="text-sm bg-gray-200 px-3 py-1 rounded font-mono">{sessionId?.substring(0, 12)}...</code>
            </div>
            <div className="flex justify-between items-center border-t pt-4">
              <span className="text-gray-600 font-semibold">{t.totalAmount[lang]}</span>
              <span className="text-2xl font-bold text-gray-900">€0,00</span>
            </div>
          </div>

          <div className="mb-8">
            <h3 className="text-lg font-semibold text-gray-800 mb-4">{t.methodTitle[lang]}</h3>
            <div className="space-y-3">
              {[
                { id: 'card', label: t.card[lang], value: 'card' },
                { id: 'apple', label: t.apple[lang], value: 'apple' },
                { id: 'google', label: t.google[lang], value: 'google' }
              ].map((method) => (
                <label key={method.id} className="flex items-center p-4 border-2 rounded-lg cursor-pointer transition hover:border-blue-500" style={{
                  borderColor: paymentMethod === method.value ? '#3b82f6' : '#e5e7eb',
                  backgroundColor: paymentMethod === method.value ? '#f0f9ff' : 'white'
                }}>
                  <input
                    type="radio"
                    name="payment"
                    value={method.value}
                    checked={paymentMethod === method.value}
                    onChange={(e) => setPaymentMethod(e.target.value as 'card' | 'apple' | 'google')}
                    className="w-5 h-5"
                  />
                  <span className="ml-3 text-gray-800 font-medium">{method.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="mb-8 bg-gray-50 border border-gray-200 rounded-lg p-5">
            <h3 className="text-base font-semibold text-gray-800 mb-2">{t.emailOptInTitle[lang]}</h3>
            <p className="text-sm text-gray-600 mb-3">{t.emailOptInDescription[lang]}</p>
            <input
              type="email"
              value={notifyEmail}
              onChange={(e) => {
                setNotifyEmail(e.target.value);
                setNotifyEmailError('');
              }}
              placeholder={t.emailOptInPlaceholder[lang]}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm mb-3"
              autoComplete="off"
            />
            <label className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer">
              <input
                type="checkbox"
                checked={notifyConsent}
                onChange={(e) => setNotifyConsent(e.target.checked)}
                className="mt-0.5 w-4 h-4"
              />
              <span>{t.emailOptInConsent[lang]}</span>
            </label>
            {notifyEmailError && <p className="text-xs text-red-600 mt-2">{notifyEmailError}</p>}
          </div>

          <button
            onClick={handleConfirmPayment}
            disabled={loading}
            className={`w-full py-4 rounded-lg font-bold text-white text-lg transition-all ${
              loading
                ? 'bg-gray-400 cursor-not-allowed'
                : 'bg-gradient-to-r from-blue-500 to-indigo-600 hover:from-blue-600 hover:to-indigo-700'
            }`}
          >
            {loading ? t.processing[lang] : t.confirm[lang]}
          </button>

          {errorMessage && (
            <p className="text-center text-sm text-red-600 mt-4">{errorMessage}</p>
          )}

          <p className="text-center text-sm text-gray-500 mt-6">
            {t.secure[lang]}
          </p>
        </div>
      </div>
    </div>
  );
}
