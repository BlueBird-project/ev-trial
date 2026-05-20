import { Routes, Route } from 'react-router-dom';
import { LanguageProvider } from './lib/LanguageContext';
import LanguageSelectPage from './pages/LanguageSelectPage';
import GeneralInformationPage from './pages/GeneralInformationPage';
import IdentityQuestionPage from './pages/IdentityQuestionPage';
import HomePage from './pages/HomePage';
import QRHandler from './pages/QRHandler';
import MessagePage from './pages/MessagePage';
import SocBatteryPage from './pages/SocBatteryPage';
import PaymentPage from './pages/PaymentPage';
import ChargingSuccessPage from './pages/ChargingSucessPage';
import AdminPage from './pages/AdminPage';
import NotFoundPage from './pages/NotFoundPage';

function App() {
  return (
    <LanguageProvider>
      <Routes>
        {/* Language selection (entry point) */}
        <Route path="/" element={<LanguageSelectPage />} />

        {/* General Information landing page (Step 1 of 3) */}
        <Route path="/general-information" element={<GeneralInformationPage />} />
        
        {/* Identity Question page (Step 1 Part B of 3) */}
        <Route path="/identity" element={<IdentityQuestionPage />} />
        
        {/* QR handler to initialize experiment session */}
        <Route path="/qr/:chargePointId" element={<QRHandler />} />
        
        {/* Demo home page */}
        <Route path="/home" element={<HomePage />} />
        
        {/* Step 2 message page (Promotion/Prevention variants) */}
        <Route path="/message/:variant/:sessionId" element={<MessagePage />} />
        
        {/* SOC and battery capacity capture for flexible charging (Step 3 of 3) */}
        <Route path="/soc-battery/:sessionId" element={<SocBatteryPage />} />
        
        {/* Payment page */}
        <Route path="/payment/:sessionId" element={<PaymentPage />} />
        
        {/* Charging success confirmation */}
        <Route path="/charging-success/:sessionId" element={<ChargingSuccessPage />} />
        
        {/* Admin dashboard */}
        <Route path="/admin" element={<AdminPage />} />

        {/* 404 catch-all */}
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </LanguageProvider>
  );
}

export default App;
