import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { API_URL } from '../lib/api';
import { useLanguage, type Language } from '../lib/LanguageContext';
import { translations } from '../lib/translations';

type VariantKey = 'promotion' | 'prevention';
type DurationOption = 'nein' | '12h' | '24h';

function getVariantTexts(variant: VariantKey, lang: Language) {
  const mt = translations.message;
  const vt = mt[variant];
  return {
    icon: variant === 'promotion' ? '☀️' : '🛡️',
    stepLabel: vt.stepLabel[lang],
    title: vt.title[lang],
    intro: vt.intro[lang],
    body: vt.body[lang],
    highlight: vt.highlight[lang],
    summaryA: vt.summaryA[lang],
    summaryB: vt.summaryB[lang],
    question: mt.question[lang],
    options: [
      { value: '12h' as const, title: mt.option12h.title[lang], subtitle: mt.option12h.subtitle[lang] },
      { value: '24h' as const, title: mt.option24h.title[lang], subtitle: mt.option24h.subtitle[lang] },
    ],
    declineLabel: mt.decline[lang],
    confirmLabel: mt.confirm[lang],
    accent: variant === 'promotion' ? '#54b6eb' : '#5d79e6',
    softBg: variant === 'promotion' ? '#eff8ff' : '#f3f5ff',
    softBorder: variant === 'promotion' ? '#bfe4fb' : '#cfd9ff',
  };
}

export default function MessagePage() {
  const { variant, sessionId } = useParams<{ variant: VariantKey; sessionId: string }>();
  const navigate = useNavigate();
  const [selectedDuration, setSelectedDuration] = useState<DurationOption | null>(null);
  const [loading, setLoading] = useState(false);
  const { lang } = useLanguage();

  if (!variant || !sessionId || !['promotion', 'prevention'].includes(variant)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#eef3f9] px-6">
        <div className="w-full max-w-md rounded-[24px] bg-white p-8 text-center shadow-[0_12px_40px_rgba(121,144,181,0.14)]">
          <h1 className="mb-3 text-2xl font-bold text-[#1f2937]">{lang === 'de' ? 'Fehler' : 'Error'}</h1>
          <p className="mb-6 text-sm text-slate-600">{lang === 'de' ? 'Ungültige Sitzungsparameter.' : 'Invalid session parameters.'}</p>
          <button
            onClick={() => navigate('/')}
            className="rounded-[14px] bg-[#9fc4ef] px-6 py-3 font-semibold text-white transition hover:bg-[#8db8e8]"
          >
            {lang === 'de' ? 'Zurück' : 'Back'}
          </button>
        </div>
      </div>
    );
  }

  const safeVariant: 'promotion' | 'prevention' = variant;
  const texts = getVariantTexts(safeVariant, lang);

  function goNext(duration: DurationOption) {
    if (duration === 'nein') {
      navigate(`/payment/${sessionId}`);
    } else {
      navigate(`/soc-battery/${sessionId}`);
    }
  }

  async function persistDecision(duration: DurationOption) {
    const chargePointId = sessionStorage.getItem('chargePointId') || 'charger-1';
    const experimentalGroup = sessionStorage.getItem('experimentalGroup') || '';
    const userPreference = sessionStorage.getItem('userPreference') || null;
    const identityType = sessionStorage.getItem('identity_type') || null;
    const qrScannedAt = sessionStorage.getItem('qrScannedAt') || null;
    const chargerNumber = sessionStorage.getItem('chargerNumber');
    const site = sessionStorage.getItem('site') || 'plb';

    sessionStorage.setItem('durationRange', duration);
    sessionStorage.setItem('messageShown', safeVariant);

    try {
      await axios.post(`${API_URL}/sessions/${sessionId}/decision`, {
        durationRange: duration,
        chargePointId,
        experimentalGroup,
        userPreference,
        identityType,
        messageShown: safeVariant,
        qrScannedAt,
        chargerNumber: chargerNumber ? parseInt(chargerNumber, 10) : null,
        site
      });
      return true;
    } catch (err) {
      console.error('Error saving decision:', err);
      return false;
    }
  }

  async function handleDecision(duration: DurationOption) {
    if (!sessionId) return;

    setLoading(true);
    const ok = await persistDecision(duration);

    if (!ok) {
      console.warn('Backend decision save failed, continuing UI flow.');
    }

    goNext(duration);
  }

  async function handleConfirm() {
    if (!selectedDuration) return;
    await handleDecision(selectedDuration);
  }

  async function handleDecline() {
    await handleDecision('nein');
  }

  return (
    <div className="min-h-screen bg-[#eef3f9] px-4 py-4">
      <div className="mx-auto max-w-[390px] text-center">
        <div className="rounded-[34px] border border-white/80 bg-[linear-gradient(180deg,#f8fbff_0%,#eef7ff_100%)] px-4 pb-6 pt-5 shadow-[0_18px_50px_rgba(141,170,210,0.18)]">
          <div className="mb-5 flex items-center gap-2 px-1">
            <div
              className="flex h-11 w-11 items-center justify-center rounded-[14px] text-[18px] shadow-[0_6px_18px_rgba(120,170,230,0.18)]"
              style={{ backgroundColor: texts.softBg }}
            >
              {texts.icon}
            </div>

            <div className="min-w-0 flex-1">
              <div className="mb-2 flex items-center gap-2">
                <div className="flex gap-1.5">
                  <span
                    className="block h-[3px] w-5 rounded-full"
                    style={{ backgroundColor: '#d4dbe7' }}
                  />
                  <span
                    className="block h-[3px] w-9 rounded-full"
                    style={{ backgroundColor: texts.accent }}
                  />
                  <span
                    className="block h-[3px] w-5 rounded-full"
                    style={{ backgroundColor: '#d4dbe7' }}
                  />
                </div>

                <span className="text-[10px] font-semibold tracking-[0.14em] text-[#8b97a8]">
                  {texts.stepLabel}
                </span>
              </div>

              <h1 className="max-w-[220px] text-left text-[18px] font-bold leading-[1.2] text-[#172033] sm:text-[19px]">
                {texts.title}
              </h1>
            </div>
          </div>

          <div className="mb-4 rounded-[22px] bg-white px-4 py-4 text-left shadow-[0_8px_24px_rgba(120,145,186,0.10)]">
            <p className="mb-4 text-[14px] leading-[1.75] text-[#364152]">{texts.intro}</p>
            <div className="mb-4 h-px bg-[#edf2f8]" />
            <p className="text-[14px] leading-[1.85] text-[#364152]">{texts.body}</p>
          </div>

          <div
            className="mb-3 rounded-[18px] border px-4 py-4 text-left shadow-[0_4px_14px_rgba(149,178,216,0.08)]"
            style={{ backgroundColor: texts.softBg, borderColor: texts.softBorder }}
          >
            <p className="text-[14px] italic leading-[1.8] text-[#3e5570]">{texts.highlight}</p>
          </div>

          <div
            className="mb-5 rounded-[16px] border px-4 py-3 text-left"
            style={{ backgroundColor: texts.softBg, borderColor: texts.softBorder }}
          >
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] font-semibold text-[#395272]">
              <span>🔋 {texts.summaryA}</span>
              <span>✓ {texts.summaryB}</span>
            </div>
          </div>

          <h2 className="mb-3 text-left text-[11px] font-bold tracking-[0.18em] text-[#8a95a7]">
            {texts.question}
          </h2>

          <div className="mb-4 space-y-3">
            {texts.options.map((option) => {
              const isSelected = selectedDuration === option.value;

              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setSelectedDuration(option.value)}
                  className={`w-full rounded-[18px] border bg-white px-4 py-4 text-left shadow-[0_6px_18px_rgba(146,167,201,0.08)] transition-all ${
                    isSelected ? 'border-[#9fc5ef]' : 'border-[#e7edf5]'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-semibold leading-[1.35] text-[#1f2937]">
                        {option.title}
                      </p>
                      <p className="mt-1 text-[12px] text-[#8a94a6]">{option.subtitle}</p>
                    </div>

                    <div
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                        isSelected ? 'border-[#7fb2ea]' : 'border-[#d6dde8]'
                      }`}
                    >
                      {isSelected && <div className="h-2.5 w-2.5 rounded-full bg-[#7fb2ea]" />}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={handleDecline}
              disabled={loading}
              className="rounded-[16px] bg-white px-4 py-3 text-[15px] font-semibold text-[#8b95a5] shadow-[0_4px_14px_rgba(145,160,190,0.10)] transition hover:bg-[#fafcff] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {texts.declineLabel}
            </button>

            <button
              type="button"
              onClick={handleConfirm}
              disabled={!selectedDuration || loading}
              className="rounded-[16px] bg-[#4a90d9] px-4 py-3 text-[15px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.45)] transition hover:bg-[#3a7bc8] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? translations.message.processing[lang] : texts.confirmLabel}
            </button>
          </div>

          <p className="mt-4 text-[11px] text-[#b0b9c8]">{translations.message.disclaimer[lang]}</p>
        </div>
      </div>
    </div>
  );
}