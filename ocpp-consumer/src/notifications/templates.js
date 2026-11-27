// Minimal templates; generic text only, WITHOUT sensitive OCPP data or complete payloads.
const SUBJECTS = {
  session_started: 'Your charging session has started',
  session_stopped: 'Your charging session has finished',
  session_issue: 'An issue was detected during your charging session',
};

const BODIES = {
  session_started: 'Hello,\n\nYour BlueBird pilot charging session has started successfully.\n',
  session_stopped: 'Hello,\n\nYour BlueBird pilot charging session has finished.\n',
  session_issue: 'Hello,\n\nAn issue was detected during your charging session. Our team is looking into it.\n',
};

function buildNotification(notificationType) {
  if (!SUBJECTS[notificationType]) {
    throw new Error(`Unknown notification type: ${notificationType}`);
  }
  return { subject: SUBJECTS[notificationType], text: BODIES[notificationType] };
}

module.exports = { buildNotification };
