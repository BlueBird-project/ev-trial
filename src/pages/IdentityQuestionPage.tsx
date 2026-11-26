import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import bluebirdLogo from '../assets/bluebird-logo-horizontal.png';
import { API_URL } from '../lib/api';
import { useLanguage } from '../lib/LanguageContext';
import { translations } from '../lib/translations';

interface IdentityOption {
  id: 'growth' | 'safety';
  label: string;
  icon: string;
  title: string;
  description: string;
}

export default function IdentityQuestionPage() {
  const navigate = useNavigate();
  const [options, setOptions] = useState<IdentityOption[]>([]);
  const [selected, setSelected] = useState<'growth' | 'safety' | null>(null);
  const [loading, setLoading] = useState(false);
  const { lang } = useLanguage();
  const t = translations.identity;

  useEffect(() => {
    const growthOption: IdentityOption = {
      id: 'growth',
      label: t.growth.label[lang],
      icon: '↗',
      title: t.growth.title[lang],
      description: t.growth.description[lang],
    };
    const safetyOption: IdentityOption = {
      id: 'safety',
      label: t.safety.label[lang],
      icon: '🛡',
      title: t.safety.title[lang],
      description: t.safety.description[lang],
    };

    const shouldReverseOrder = Math.random() > 0.5;
    setOptions(shouldReverseOrder ? [safetyOption, growthOption] : [growthOption, safetyOption]);
  }, [lang]);

  async function handleIdentitySelect() {
    if (!selected || !options.length) return;

    setLoading(true);

    const chargePointId = sessionStorage.getItem('chargePointId') || 'charger-1';

    try {
      const response = await axios.post(`${API_URL}/sessions/create`, {
        chargePointId,
        identity_type: selected
      });

      const { sessionId, experimentalGroup, nextScreen, messageShown } = response.data;

      sessionStorage.setItem('sessionId', sessionId);
      sessionStorage.setItem('chargePointId', chargePointId);
      sessionStorage.setItem('experimentalGroup', experimentalGroup || '');
      sessionStorage.setItem('messageShown', messageShown || '');
      sessionStorage.setItem('identity_type', selected);

      if (nextScreen === 'promotion_message' || messageShown === 'promotion') {
        navigate(`/message/promotion/${sessionId}`);
        return;
      }

      if (nextScreen === 'prevention_message' || messageShown === 'prevention') {
        navigate(`/message/prevention/${sessionId}`);
        return;
      }

      const matchedVariant = selected === 'growth' ? 'promotion' : 'prevention';
      navigate(`/message/${matchedVariant}/${sessionId}`);
    } catch (err) {
      console.error('Error selecting identity:', err);

      const fallbackSessionId = crypto.randomUUID();
      sessionStorage.setItem('sessionId', fallbackSessionId);
      sessionStorage.setItem('chargePointId', chargePointId);
      sessionStorage.setItem('identity_type', selected);

      const matchedVariant = selected === 'growth' ? 'promotion' : 'prevention';
      navigate(`/message/${matchedVariant}/${fallbackSessionId}`);
    }
  }

  if (!options.length) {
    return (
      <div className="min-h-screen bg-[#f3f6fb] flex items-center justify-center px-6">
        <div className="text-center">
          <div className="inline-block h-12 w-12 animate-spin rounded-full border-[3px] border-[#dbe4f2] border-t-[#6ea8e5]" />
          <p className="mt-4 text-sm text-slate-500">{t.loadingText[lang]}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#eef3f9] px-4 py-6">
      <div className="mx-auto max-w-[390px]">
        <div className="overflow-hidden rounded-[34px] border border-white/80 bg-[linear-gradient(180deg,#fdfefe_0%,#f4f8fd_100%)] shadow-[0_18px_50px_rgba(141,170,210,0.18)]">
          <div className="px-5 pb-6 pt-5">
            <div className="mb-4 flex items-center gap-3">
              <img
                src={bluebirdLogo}
                alt="BlueBird"
                className="h-10 w-auto shrink-0 object-contain"
              />
              <p className="text-[11px] font-semibold tracking-[0.18em] text-[#20324d]">
                SMART CHARGING
              </p>
            </div>

            <div className="mb-4">
              <div className="mb-3 flex items-center gap-2">
                <div className="h-[4px] w-14 rounded-full bg-[#5ea3e8]" />
                <div className="h-[4px] w-10 rounded-full bg-[#d9e4f3]" />
                <div className="h-[4px] w-10 rounded-full bg-[#d9e4f3]" />
                <p className="ml-2 text-[10px] font-semibold tracking-[0.18em] text-slate-400">
                  {t.step[lang]}
                </p>
              </div>

              <h1
                className="max-w-[285px] text-[25px] leading-[1.02] text-[#172033] sm:text-[28px]"
                style={{
                  fontFamily: 'Georgia, Times New Roman, serif',
                  fontWeight: 700
                }}
              >
                {t.title[lang]}
              </h1>
            </div>

            <div className="space-y-3">
              {options.map((option) => {
                const isSelected = selected === option.id;
                const isGrowth = option.id === 'growth';

                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setSelected(option.id)}
                    className={`relative w-full rounded-[22px] border px-4 py-4 text-left transition-all duration-200 ${
                      isSelected
                        ? 'border-[#a7caef] bg-[#f5f9ff] shadow-[0_10px_24px_rgba(124,166,214,0.12)]'
                        : 'border-[#e8eef6] bg-white shadow-[0_8px_18px_rgba(145,163,191,0.07)] hover:border-[#d7e6f8] hover:bg-[#fbfdff]'
                    }`}
                  >
                    <div className="absolute right-4 top-4">
                      <div
                        className={`h-5 w-5 rounded-full border transition-all ${
                          isSelected
                            ? 'border-[#78afe8] bg-[#78afe8] shadow-[inset_0_0_0_4px_white]'
                            : 'border-[#d6dde9] bg-white'
                        }`}
                      />
                    </div>

                    <div className="flex gap-3">
                      <div
                        className={`mt-0.5 flex h-12 w-12 shrink-0 items-center justify-center rounded-[16px] text-[22px] font-bold ${
                          isGrowth
                            ? 'bg-[#dff1ff] text-[#5aa8e8]'
                            : 'bg-[#eaf2ff] text-[#6d8fda]'
                        }`}
                      >
                        {option.icon}
                      </div>

                      <div className="min-w-0 pr-8">
                        <p
                          className={`mb-1.5 text-[10px] font-bold tracking-[0.18em] ${
                            isGrowth ? 'text-[#76b7e8]' : 'text-[#84a3de]'
                          }`}
                        >53 
                          {option.label}
                        </p>

                        <h3
                          className="mb-2 max-w-[210px] text-[16px] leading-[1.08] text-[#1d2538] sm:max-w-[225px] sm:text-[17px]"
                          style={{
                            fontFamily: 'Georgia, Times New Roman, serif',
                            fontWeight: 700
                          }}
                        >
                          {option.title}
                        </h3>

                        <p className="max-w-[240px] text-[12.5px] leading-[1.5] text-slate-600">
                          {option.description}
                        </p>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            <button
              onClick={handleIdentitySelect}
              disabled={!selected || loading}
              className="mt-5 w-full rounded-[18px] bg-[#4a90d9] px-5 py-3.5 text-[15px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.45)] transition-all duration-200 hover:bg-[#3a7bc8] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? t.processing[lang] : t.cta[lang]}
            </button>

            <p className="mt-3 text-center text-[11px] text-slate-400">
              {t.noWrong[lang]}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}