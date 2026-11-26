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
import IntegrationMonitorPage from './pages/IntegrationMonitorPage';
import EmailTemplatesPage from './pages/EmailTemplatesPage';
import EventMappingsPage from './pages/EventMappingsPage';
import SendTestEmailPage from './pages/SendTestEmailPage';
import SmtpSettingsPage from './pages/SmtpSettingsPage';
import ChargerManagementPage from './pages/ChargerManagementPage';
import BluebirdChargerPage from './pages/BluebirdChargerPage';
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

        {/* Charger Management (petición Eduardo/Jorit 26/11/2026): URL pública dinámica por hash de cargador */}
        <Route path="/bluebird/:chargerHash" element={<BluebirdChargerPage />} />
        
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

        {/* Integration Monitor: OCPP/MQTT pipeline observability + controlled local demo */}
        <Route path="/admin/integration-monitor" element={<IntegrationMonitorPage />} />

        {/* Email notifications admin suite (templates, event mappings, manual test sends, SMTP status) */}
        <Route path="/admin/email-templates" element={<EmailTemplatesPage />} />
        <Route path="/admin/event-mappings" element={<EventMappingsPage />} />
        <Route path="/admin/send-test-email" element={<SendTestEmailPage />} />
        <Route path="/admin/smtp-settings" element={<SmtpSettingsPage />} />

        {/* Charger Management: hotels/chargers/connectors + QR identifiers */}
        <Route path="/admin/charger-management" element={<ChargerManagementPage />} />

        {/* 404 catch-all */}
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </LanguageProvider>
  );
}

export default App;
