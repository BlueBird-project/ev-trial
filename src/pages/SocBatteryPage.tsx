import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { API_URL } from '../lib/api';
import { useLanguage } from '../lib/LanguageContext';
import { translations } from '../lib/translations';

// [NEW] SocBatteryPage: Third screen (Step 3 of 3) for flexible charging branches
// Captures Initial SOC (%) and Battery Capacity (kWh) before proceeding to payment.
// Mandatory for users who selected 12h or 24h flexibility.

export default function SocBatteryPage() {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const { lang } = useLanguage();
  const t = translations.socBattery;
  
  const [soc, setSoc] = useState<string>('50');
  const [batteryCapacity, setBatteryCapacity] = useState<string>('60');
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // [NEW] Validate form inputs: SOC 0-100%, Capacity > 0
  function validateForm(): boolean {
    const newErrors: Record<string, string> = {};
    
    const socNum = parseFloat(soc);
    if (isNaN(socNum) || socNum < 0 || socNum > 100) {
      newErrors.soc = t.socError[lang];
    }
    
    const capacityNum = parseFloat(batteryCapacity);
    if (isNaN(capacityNum) || capacityNum <= 0) {
      newErrors.capacity = t.capacityError[lang];
    }
    
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  }

  // [NEW] Handle form submission: store SOC and capacity, then proceed to payment
  async function handleContinue() {
    if (!validateForm()) return;

    setLoading(true);

    try {
      // Save SOC and battery capacity to backend
      await axios.post(`${API_URL}/sessions/${sessionId}/soc-battery`, {
        soc: parseFloat(soc),
        batteryCapacity: parseFloat(batteryCapacity)
      });

      sessionStorage.setItem('soc', soc);
      sessionStorage.setItem('batteryCapacity', batteryCapacity);
      
      navigate(`/payment/${sessionId}`);
    } catch (err) {
      console.error('Error saving SOC/battery:', err);
      alert(t.errorAlert[lang]);
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 via-white to-gray-50 px-4 py-8">
      <div className="max-w-md mx-auto bg-white rounded-3xl shadow-[0_2px_8px_rgba(0,0,0,0.08)] p-8">
        
        {/* [NEW] Step indicator */}
        <div className="text-center mb-6">
          <p className="text-xs font-semibold text-gray-500 uppercase letter-spacing-wider mb-4">
            {t.step[lang]}
          </p>
          <div className="h-0.5 w-2/3 mx-auto bg-gradient-to-r from-blue-400 to-transparent rounded-full mb-6" />
        </div>

        {/* [NEW] Title */}
        <h1 className="text-3xl font-bold text-gray-900 mb-2 text-center">
          {t.title[lang]}
        </h1>
        <p className="text-center text-gray-600 mb-8">
          {t.subtitle[lang]}
        </p>

        {/* [NEW] Form section: SOC input */}
        <div className="mb-6">
          <label htmlFor="soc" className="block text-sm font-semibold text-gray-900 mb-2">
            {t.socLabel[lang]}
          </label>
          <input
            id="soc"
            type="number"
            min="0"
            max="100"
            step="1"
            value={soc}
            onChange={(e) => setSoc(e.target.value)}
            className={`w-full px-4 py-3 rounded-xl border-2 text-gray-900 font-medium text-lg transition-colors ${
              errors.soc
                ? 'border-red-400 bg-red-50'
                : 'border-gray-200 bg-gray-50 focus:border-blue-400 focus:bg-white'
            } focus:outline-none`}
            placeholder={t.socPlaceholder[lang]}
          />
          {errors.soc && <p className="text-red-600 text-sm mt-2">{errors.soc}</p>}
          <p className="text-xs text-gray-500 mt-2">{t.socHint[lang]}</p>
        </div>

        {/* [NEW] Form section: Battery Capacity input */}
        <div className="mb-8">
          <label htmlFor="capacity" className="block text-sm font-semibold text-gray-900 mb-2">
            {t.capacityLabel[lang]}
          </label>
          <input
            id="capacity"
            type="number"
            min="0.1"
            step="0.1"
            value={batteryCapacity}
            onChange={(e) => setBatteryCapacity(e.target.value)}
            className={`w-full px-4 py-3 rounded-xl border-2 text-gray-900 font-medium text-lg transition-colors ${
              errors.capacity
                ? 'border-red-400 bg-red-50'
                : 'border-gray-200 bg-gray-50 focus:border-blue-400 focus:bg-white'
            } focus:outline-none`}
            placeholder={t.capacityPlaceholder[lang]}
          />
          {errors.capacity && <p className="text-red-600 text-sm mt-2">{errors.capacity}</p>}
          <p className="text-xs text-gray-500 mt-2">{t.capacityHint[lang]}</p>
        </div>

        {/* [NEW] Info highlight */}
        <div className="bg-blue-50 border-l-4 border-blue-300 p-4 rounded-r-lg mb-8">
          <p className="text-sm text-blue-900">
            {t.infoBox[lang]}
          </p>
        </div>

        {/* [NEW] Primary CTA: Continue to payment */}
        <button
          onClick={handleContinue}
          disabled={loading}
          className="w-full py-4 rounded-2xl font-bold text-base bg-blue-500 text-white hover:bg-blue-600 transition-colors shadow-[0_2px_8px_rgba(59,130,246,0.2)] disabled:opacity-50 disabled:cursor-not-allowed mb-4"
        >
          {loading ? t.processing[lang] : t.cta[lang]}
        </button>

        {/* [NEW] Secondary link: back */}
        <button
          onClick={() => navigate(-1)}
          className="w-full text-gray-500 hover:text-gray-700 text-sm font-medium py-2"
        >
                    {t.back[lang]}
        </button>
      </div>
    </div>
  );
}
