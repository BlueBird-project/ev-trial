// DEPRECATED (2026-11-25): superseded by the persistent template editor in MySQL
// (backend/src/adminRoutes.ts + email-notifications/src/templateStore.js + templateRenderer.js).
// No live code imports this file anymore; it is kept only as a historical reference of the
// original texts. Do not reactivate it: real templates are now managed from Email Templates.
//
// Provisional, bilingual (German + English in the same message) email templates. Generic
// texts, easy to replace once Jorit/Mona send the definitive versions. They do not include
// specific charger safety instructions or issue-resolution guidance (that must be
// provided by EWH), nor any personal data beyond the connector number.

function wrapHtml({ titleDe, titleEn, bodyDe, bodyEn }) {
  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>BlueBird EV Charging Trial</title>
</head>
<body style="margin:0;padding:0;background-color:#f3f4f6;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f3f4f6;padding:24px 0;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" style="max-width:480px;background-color:#ffffff;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="background:linear-gradient(135deg,#3b82f6,#4f46e5);padding:24px;text-align:center;">
              <span style="color:#ffffff;font-size:20px;font-weight:bold;">BlueBird EV Charging Trial</span>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;">
              <h2 style="margin:0 0 8px;color:#111827;font-size:18px;">${titleDe}</h2>
              <p style="margin:0 0 20px;color:#374151;font-size:14px;line-height:1.5;">${bodyDe}</p>
              <hr style="border:none;border-top:1px solid #e5e7eb;margin:20px 0;" />
              <h2 style="margin:0 0 8px;color:#111827;font-size:18px;">${titleEn}</h2>
              <p style="margin:0;color:#374151;font-size:14px;line-height:1.5;">${bodyEn}</p>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 24px;background-color:#f9fafb;text-align:center;">
              <span style="color:#9ca3af;font-size:11px;">BlueBird BC7 / EWH &middot; EV Charging Trial (Pilotprojekt / Pilot project)</span>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function connectorLabel(connectorNumber) {
  // Plain ASCII on purpose (avoids special characters that some email clients render poorly).
  return connectorNumber ? `C${connectorNumber}` : 'n/a';
}

function buildWelcome({ connectorNumber } = {}) {
  const connector = connectorLabel(connectorNumber);
  const titleDe = 'Ihre Ladesitzung hat begonnen';
  const titleEn = 'Your charging session has started';
  const bodyDe = `Ihre Ladesitzung am Ladepunkt ${connector} im Rahmen des BlueBird-Pilotprojekts hat begonnen. Wir informieren Sie automatisch, wenn der Ladevorgang abgeschlossen ist.`;
  const bodyEn = `Your charging session at connector ${connector} as part of the BlueBird pilot project has started. We will notify you automatically once charging has finished.`;
  return {
    subject: 'BlueBird EV Trial: Ladevorgang gestartet / Charging started',
    html: wrapHtml({ titleDe, titleEn, bodyDe, bodyEn }),
    text: `${titleDe}\n${bodyDe}\n\n${titleEn}\n${bodyEn}\n`,
  };
}

function buildIssue({ connectorNumber, issueCode } = {}) {
  const connector = connectorLabel(connectorNumber);
  const titleDe = 'Hinweis zu Ihrer Ladesitzung';
  const titleEn = 'Notice about your charging session';
  const bodyDe = `Bei Ihrer Ladesitzung am Ladepunkt ${connector} wurde ein Hinweis erkannt (Code: ${issueCode || 'n/a'}). Unser Team prüft dies; Sie müssen nicht selbst eingreifen.`;
  const bodyEn = `A notice was detected during your charging session at connector ${connector} (code: ${issueCode || 'n/a'}). Our team is reviewing it; no action is required from you.`;
  return {
    subject: 'BlueBird EV Trial: Hinweis zur Ladesitzung / Charging notice',
    html: wrapHtml({ titleDe, titleEn, bodyDe, bodyEn }),
    text: `${titleDe}\n${bodyDe}\n\n${titleEn}\n${bodyEn}\n`,
  };
}

function buildFinished({ connectorNumber } = {}) {
  const connector = connectorLabel(connectorNumber);
  const titleDe = 'Ihre Ladesitzung ist abgeschlossen';
  const titleEn = 'Your charging session has finished';
  const bodyDe = `Ihre Ladesitzung am Ladepunkt ${connector} ist abgeschlossen. Vielen Dank für Ihre Teilnahme am BlueBird-Pilotprojekt.`;
  const bodyEn = `Your charging session at connector ${connector} has finished. Thank you for taking part in the BlueBird pilot project.`;
  return {
    subject: 'BlueBird EV Trial: Ladevorgang abgeschlossen / Charging finished',
    html: wrapHtml({ titleDe, titleEn, bodyDe, bodyEn }),
    text: `${titleDe}\n${bodyDe}\n\n${titleEn}\n${bodyEn}\n`,
  };
}

module.exports = { buildWelcome, buildIssue, buildFinished };
