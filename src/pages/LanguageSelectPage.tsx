import { useNavigate } from 'react-router-dom';
import { useLanguage } from '../lib/LanguageContext';
import bluebirdLogo from '../assets/bluebird-logo-horizontal.png';

export default function LanguageSelectPage() {
  const navigate = useNavigate();
  const { setLang } = useLanguage();

  function handleSelect(lang: 'de' | 'en') {
    setLang(lang);
    navigate('/general-information');
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 via-white to-gray-50 flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-[0_2px_8px_rgba(0,0,0,0.08)] p-8">
        <div className="flex justify-center mb-8">
          <img src={bluebirdLogo} alt="BlueBird" className="h-16 object-contain" />
        </div>

        <h1 className="text-2xl font-bold text-gray-900 text-center mb-2">
          Sprache / Language
        </h1>
        <p className="text-gray-500 text-center text-sm mb-8">
          Bitte wählen Sie Ihre Sprache / Please select your language
        </p>

        <div className="grid grid-cols-2 gap-4">
          <button
            onClick={() => handleSelect('de')}
            className="flex flex-col items-center gap-3 p-6 rounded-2xl border-2 border-gray-200 hover:border-blue-400 hover:bg-blue-50 transition-all"
          >
            <span className="text-5xl">🇩🇪</span>
            <span className="text-lg font-semibold text-gray-900">Deutsch</span>
          </button>

          <button
            onClick={() => handleSelect('en')}
            className="flex flex-col items-center gap-3 p-6 rounded-2xl border-2 border-gray-200 hover:border-blue-400 hover:bg-blue-50 transition-all"
          >
            <span className="text-5xl">🇬🇧</span>
            <span className="text-lg font-semibold text-gray-900">English</span>
          </button>
        </div>
      </div>
    </div>
  );
}
