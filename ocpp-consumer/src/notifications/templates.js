// Plantillas mínimas; solo texto genérico, SIN datos de OCPP sensibles ni payloads completos.
const SUBJECTS = {
  session_started: 'Tu sesión de carga ha comenzado',
  session_stopped: 'Tu sesión de carga ha finalizado',
  session_issue: 'Incidencia detectada en tu sesión de carga',
};

const BODIES = {
  session_started: 'Hola,\n\nTu sesión de carga del piloto BlueBird ha comenzado correctamente.\n',
  session_stopped: 'Hola,\n\nTu sesión de carga del piloto BlueBird ha finalizado.\n',
  session_issue: 'Hola,\n\nSe ha detectado una incidencia durante tu sesión de carga. Nuestro equipo lo está revisando.\n',
};

function buildNotification(notificationType) {
  if (!SUBJECTS[notificationType]) {
    throw new Error(`Tipo de notificación desconocido: ${notificationType}`);
  }
  return { subject: SUBJECTS[notificationType], text: BODIES[notificationType] };
}

module.exports = { buildNotification };
