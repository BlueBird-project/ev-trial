# Decisiones pendientes de EWH / Jorit

Este documento recopila explícitamente lo que **no se ha inventado** y requiere confirmación externa antes de avanzar a producción.

## 1. OP-38 — Correlación encuesta ↔ transacción OCPP (CRÍTICO)

El contrato actual de EWH no incluye ningún identificador compartido entre la encuesta (nuestra app) y la transacción real (`transaction_id` del OCPP Manager). Por diseño, esta implementación:

- **Nunca** asocia automáticamente una encuesta a una transacción con el estado `confirmed`.
- Como mucho, propone (`suggested`) un único candidato cuando hay exactamente una encuesta en espera para ese conector.
- Si hay más de una encuesta candidata simultánea, se marca `ambiguous` y se registran **todos** los candidatos (tabla `charging_session_link_candidates`) para revisión manual.
- La promoción de `suggested`/`ambiguous` a `confirmed` **no está automatizada**: requiere una decisión de negocio o un mecanismo de correlación determinista que Jorit/EWH debe aportar (p. ej., un identificador de sesión compartido, un código mostrado en el cargador, etc.).

**Qué necesitamos de Jorit:** ¿existe o puede existir un identificador determinista compartido entre el inicio de la encuesta y la transacción OCPP? Sin esto, la correlación seguirá siendo manual/asistida, nunca automática al 100%.

## 2. Obligatoriedad exacta de los campos de `user_events`

Confirmado el listado de campos (`v, id, ts, transaction_id, skip, group, identity, framing, flex, soc, capacity`) y los valores de `flex`. **No confirmado**: qué campos son estrictamente obligatorios más allá de `transaction_id`/`flex`/`id`/`ts`/`v`. Esta implementación asume que el resto son opcionales (ver `docs/CONTRACTS.md`).

## 3. Semántica del evento `issue`

Confirmado que `issue` **no** implica necesariamente fin de sesión (principio de diseño ya aplicado: `ocpp-consumer` no cambia `status` ante un `issue`). **No confirmado**: qué debe ocurrir después — ¿la sesión puede continuar y recibir un `stopped` normal más tarde? ¿Hay un timeout tras el cual un `issue` sin `stopped` posterior deba tratarse como fallo? Pendiente de confirmar.

## 4. Ventana de correlación temporal

No se usa ninguna ventana temporal como prueba suficiente de correspondencia (cumpliendo la restricción explícita). Actualmente la búsqueda de candidatos no tiene límite temporal (busca cualquier encuesta en estado `awaiting_charge_start` para ese conector). **Pendiente:** definir si debe existir un tiempo de expiración razonable (p. ej., "si han pasado más de X horas sin `started`, la encuesta se considera `expired_unmatched`") — no implementado todavía porque inventar ese número sin validarlo sería una regla de negocio no confirmada.

## 5. Notificaciones por email (Fase 6) — ACTUALIZADO 2026-11-24 (reunión EWH 23/11/2026)

Tras la reunión del 23/11/2026, el módulo de notificaciones fue **rediseñado por completo** como
servicio desacoplado `email-notifications/` (sustituye al módulo anterior dentro de
`ocpp-consumer/src/notifications/`, que queda como código muerto/deprecado — nunca llegó a
conectarse al pipeline real). Implementado y probado end-to-end con Mailpit en LOCAL DEMO.

- **Captura de email:** ahora SÍ existe un formulario (opcional) en `PaymentPage.tsx`, al final del
  flujo, antes de que la sesión de carga empiece realmente. Checkbox de consentimiento explícito
  obligatorio para registrar el contacto.
- **Almacenamiento:** EXCLUSIVAMENTE en memoria RAM del proceso `email-notifications` (`Map` en
  `contactStore.js`). La tabla `driver_contacts` (schema antiguo) queda **sin uso funcional**: ningún
  código escribe en ella desde esta fecha. Se mantiene en el esquema por no ser destructivo; purga
  segura recomendada: `TRUNCATE TABLE driver_contacts;` (confirmado vacía en la auditoría del
  24/11/2026, nunca llegó a recibir datos).
- **Resuelto — Bloqueo "no hay UI para capturar email":** ya resuelto, ver arriba.
- **Sigue bloqueado — credenciales SMTP reales:** `EMAIL_DRY_RUN=true` por defecto en
  `docker-compose.yml` (sandbox/producción). Solo se envían correos reales (a Mailpit, nunca a
  Internet) en `docker-compose.mqtt-local.yml` (LOCAL DEMO).
- **Sigue pendiente — OP-55 (política de retención):** los TTLs de limpieza de contactos en RAM
  (`PENDING_CONTACT_TTL_MINUTES=180`, `ACTIVE_SESSION_TTL_MINUTES=720`) son valores conservadores
  **solo para desarrollo**, inventados para evitar fugas de memoria en pruebas largas. Requieren
  aprobación explícita de EWH antes de usarse como referencia de producción.
- **Nuevo — códigos de incidencia (`issue`):** Jorit/Mona todavía deben confirmar los códigos
  definitivos. `ISSUE_CODE_ALLOWLIST` está vacía por defecto (ningún código real habilitado); existen
  códigos ficticios (`TEST_CONNECTOR_FAULT`, `TEST_OVERHEAT_WARNING`) activables solo con
  `ISSUE_TEST_CODES_ENABLED=true` (únicamente en el override local).
- **Nuevo — plantillas de email:** textos provisionales bilingües (alemán + inglés), sin
  instrucciones de seguridad específicas (eso debe aportarlo EWH). **Actualizado 2026-11-25**: ya
  no viven hardcodeadas en `email-notifications/src/templates.js` (deprecado, nunca importado desde
  esta fecha) — ahora son editables desde la pantalla **Email Templates** del panel admin y se
  persisten en la tabla `email_templates`. Ver sección "Plantillas, asociaciones y envío manual" del
  README.
- **Nuevo 2026-11-25 — asociaciones evento→plantilla (`email_event_mappings`):** tabla creada
  SIEMPRE VACÍA por la migración 006 (verificado de nuevo en esta revisión: 0 filas en una
  instalación recién migrada). Sin ninguna asociación activa, NINGÚN evento dispara un correo
  automático (`no_active_mapping`), independientemente del modo (`local_demo`/`local_real_smtp_test`/
  `ewh_production`). Las dos plantillas de ejemplo (`Welcome (demo)`, `Finished (demo)`,
  `is_demo=1`) existen pero están inertes mientras no se les asocie manualmente un evento activo
  desde la pantalla **Event Mappings**. El botón "Seed demo mapping" que crea/activa esa asociación
  de ejemplo está bloqueado por el backend (`checkDemoModeAvailable()`, 403 si no es LOCAL DEMO) y
  oculto en el frontend fuera de ese modo.
- **Nuevo — distribución de eventos:** `mqtt-bridge` ahora publica a un exchange `fanout`
  (`ocpp_manager_events_fanout`) en lugar de directamente a la cola de `ocpp-consumer`, para que
  `email-notifications` reciba también todos los eventos sin competir por los mismos mensajes.

## 5bis. Auditoría de Mailpit (2026-11-24) — herramienta de desarrollo, NO para EWH

Mailpit (`axllent/mailpit`) se usa EXCLUSIVAMENTE en `docker-compose.mqtt-local.yml` (LOCAL DEMO),
nunca en la configuración base ni en ningún despliegue de EWH. Auditoría realizada:

- **Persistencia:** el contenedor NO monta ningún volumen Docker y no se define `MP_DATABASE`. Según
  la documentación oficial de Mailpit (https://mailpit.axllent.org/docs/configuration/runtime-options/),
  el comportamiento por defecto sin `MP_DATABASE` es "a local temporary file which is auto-deleted
  when Mailpit exits". Es decir: los correos de prueba viven en un fichero SQLite temporal dentro del
  contenedor y desaparecen al destruirlo (`docker compose down`); NO se han añadido volúmenes propios.
- **Puertos:** solo expuestos en loopback (`127.0.0.1:8025` UI, `127.0.0.1:1025` SMTP), nunca a la red.
- **Retención:** `MP_MAX_MESSAGES` (valor por defecto de Mailpit: 500) purga automáticamente los
  mensajes más antiguos; no se ha cambiado este valor.
- **Decisión arquitectónica (confirmada):** Mailpit queda limitado a LOCAL DEMO con direcciones
  ficticias. NUNCA se incluye en el despliegue operativo de EWH. No se ha desarrollado ni se
  desarrollará un servidor SMTP propio (se usa Nodemailer contra servidores SMTP estándar).
- **Aviso importante (no inventado, documentado explícitamente):** que nuestro servicio no persista
  la dirección NO significa que ningún servidor SMTP lo haga. El proveedor SMTP real (y el propio
  destinatario) pueden conservar copias del mensaje por su propia política, fuera de nuestro control.

## 5ter. SMTP configurable — 3 modos (implementado 2026-11-24)

Ver `email-notifications/src/config.js` (`EMAIL_MODE`) y `docker-compose.local-real-smtp.yml`:

- `local_demo` (Mailpit) y `ewh_production` (sin Mailpit, pendiente de credenciales EWH) ya están
  implementados y en uso.
- `local_real_smtp_test` permite un envío real de prueba (p. ej. a una Gmail propia) pero exige
  **tres** activaciones explícitas independientes: `EMAIL_DRY_RUN=false`, `ENABLE_REAL_SMTP_TEST=true`,
  y que el destinatario esté en `EMAIL_RECIPIENT_ALLOWLIST` (no vacía). Ninguna de las tres por sí
  sola basta. **No se ha ejecutado ninguna prueba de envío real** en esta sesión por no disponer de
  credenciales SMTP reales autorizadas por el operador — queda preparado y documentado, pendiente de
  que Eduardo/el operador configure su propio `.env` y secreto (ver README, sección "Tres modos").
- La validación TLS del certificado del servidor NUNCA se desactiva (ver `mailer.js`); existe un
  endpoint de verificación de conexión SMTP que no envía ningún correo, accesible desde Integration
  Monitor ("🔌 Verify SMTP connection").

## 5quater. Corrección de `skipped_no_link` (2026-11-24)

Se identificaron y corrigieron DOS causas reales de `skipped_no_link`:

1. **Condición de carrera entre consumidores del mismo fanout**: `ocpp-consumer` y
   `email-notifications` procesan el mismo evento `started` en paralelo; a veces
   `email-notifications` consultaba `charging_session_links` antes de que `ocpp-consumer` terminara
   de escribir la fila. Mitigado con un reintento acotado (hasta 6 intentos, 400 ms).
2. **Correlación genuinamente `ambiguous` o inexistente** (p. ej. una encuesta nunca llegó a
   `awaiting_charge_start`, o había dos encuestas candidatas simultáneas en el mismo conector): este
   caso **requiere intervención humana por diseño** (no se inventa una asociación). Se añadió un
   mecanismo de reconciliación accesible desde Integration Monitor (botón "Resolve" en las filas
   `skipped_no_link`): confirma la correlación correcta (eligiendo entre los candidatos reales,
   nunca arbitrariamente) y dispara un reenvío seguro y no duplicado del Welcome pendiente, sin crear
   ninguna transacción OCPP nueva.
- **Bug real encontrado y corregido durante las pruebas**: un `module.exports` duplicado en
  `email-notifications/src/consumer.js` sobreescribía silenciosamente la nueva función de
  reconciliación (`reconcileTransaction is not a function` en los logs). Corregido y reverificado
  con una prueba E2E real de correlación `ambiguous` → confirmación manual → envío del Welcome.

## 6. Despliegue en infraestructura de EWH

No se asume que EWH vaya a usar la misma topología de contenedores (Docker Compose tal cual). La configuración actual es válida para desarrollo/pruebas y como referencia, pero el despliegue real en su infraestructura debe validarse con ellos (orquestador, redes, gestión de secretos corporativa, etc.).

## 7. Política de reintento/expiración del hostname del sandbox

El hostname cambió de `sandbox.ewhindelang.de` a `sndbx.ewhindelang.de` sin previo aviso en la documentación original. Recomendación: confirmar con Jorit si hay más valores de la documentación de onboarding que deban revalidarse antes de considerar "Docker v1" completo.

## 8. Resuelto en auditoría 2026-11-19: semántica de timestamps

Antes de esta auditoría, `ts` en `user_events` se construía con la hora de construcción del paquete (incorrecto). **Ya corregido**: `ts` ahora proviene siempre de `trial_sessions.survey_submitted_at` (momento real de envío de la encuesta, fijado por el servidor), separado de `qr_scanned_at` (momento del escaneo, solo informativo). Ver `docs/CONTRACTS.md`.

## 9. Hallazgos de seguridad/despliegue (auditoría 2026-11-19)

- `backend`, `consumer` (legado) y `frontend` no tienen `healthcheck` en `docker-compose.yml` (solo `db`, `rabbitmq`, `mqtt-bridge`, `ocpp-consumer` sí). No se ha añadido para no introducir cambios fuera del alcance solicitado; recomendado para v1.1.
- La dependencia `xlsx` (usada en el export del `AdminPage`) tiene 2 vulnerabilidades conocidas (prototype pollution, ReDoS) **sin fix disponible en npm** a día de hoy. Requiere evaluar una librería alternativa o el build oficial de SheetJS fuera de npm en una futura versión.
- Las contraseñas de MySQL (`rootpassword123`) y RabbitMQ (`guest`/`guest`) siguen en texto plano en `docker-compose.yml` (preexistente, no introducido por esta auditoría). No se han rotado en esta pasada por el riesgo de romper múltiples servicios dependientes sin coordinación explícita; recomendado migrarlas a Docker Secrets antes de cualquier despliegue real.

## 10. Hallazgos de la revisión final previa a GitHub (2026-11-25)

- **(Corregido)** `db` (MySQL, puerto 3307) y `rabbitmq` (5672/15672) publicaban sus puertos en
  todas las interfaces de red (`0.0.0.0`) en `docker-compose.yml`. Ahora están restringidos a
  `127.0.0.1` (solo accesibles desde la propia máquina) — no cambia nada en desarrollo local, pero
  evita exposición accidental si este `docker-compose.yml` se ejecuta tal cual en un servidor
  compartido/accesible desde fuera. `mqtt-bridge`, `ocpp-consumer` y `email-notifications` ya NO
  publicaban ningún puerto al host (correcto, sin cambios).
- **(Pendiente, importante, preexistente)** El acceso desde navegador a Integration Monitor y a las
  4 páginas administrativas nuevas (Email Templates, Event Mappings, Send Test Email, SMTP Settings)
  depende ÍNTEGRAMENTE de `ADMIN_LOCAL_AUTO_LOGIN=true` (cookie de sesión automática, sin pedir ningún
  token). El fallback por `ADMIN_API_TOKEN` (`x-admin-token` header o `?token=`, ver
  `backend/src/adminRoutes.ts: requireAdminToken`) solo funciona para llamadas directas a la API
  (curl/Postman/scripts) — **no existe ningún formulario de login en el frontend** para introducir
  ese token manualmente. Con la configuración segura por defecto
  (`ADMIN_LOCAL_AUTO_LOGIN=false`, la de `docker-compose.yml` base/`ewh_production`), el navegador
  mostrará "Could not connect automatically" y Eduardo/Jorit no podrán usar estas pantallas desde el
  navegador. Esto es una limitación arquitectónica preexistente (no introducida en esta fase) que
  debe resolverse con una decisión explícita antes de un despliegue real: opción A) exponer el panel
  solo dentro de una red ya confiada (VPN/túnel SSH/firewall) y entonces sí activar
  `ADMIN_LOCAL_AUTO_LOGIN=true` igual que en LOCAL DEMO; opción B) desarrollar un formulario de login
  con el token en una futura iteración (fuera del alcance de esta revisión, que no debía añadir
  funcionalidades nuevas). No se ha tomado ninguna decisión ni se ha construido nada nuevo al
  respecto: queda documentado para que Jorit/Eduardo decidan.
- **(Recordatorio, ya auditado el 24/11, sigue vigente)** La tabla `driver_contacts` (con columna
  `email`) definida en `backend/migrations/001_ocpp_integration.sql` sigue sin ningún código que la
  lea o escriba (confirmado de nuevo por grep en esta revisión). Es esquema muerto compatible con el
  diseño RAM-only actual. No se ha eliminado en esta pasada (instrucción explícita: no borrar datos
  sin verificar procedencia); recomendado una migración de limpieza (`DROP TABLE driver_contacts;`)
  en una futura versión, tras confirmar con el equipo que no hay ninguna dependencia externa.
- `app.use(cors())` en `backend/src/server.ts` acepta cualquier origen por defecto (sin restricción
  explícita). En el flujo normal del navegador esto es de bajo riesgo porque Vite sirve `/api` como
  proxy same-origin (nunca hay petición cross-origin real desde el navegador del conductor/admin),
  pero se recomienda fijar un `origin` explícito en `cors({ origin: [...] })` antes de cualquier
  despliegue compartido fuera de `localhost`.

## 11. Charger Management (petición Eduardo/Jorit 26/11/2026)

- **Qué necesitamos de Jorit:** confirmación del dominio real (`laden.energiewendeinfrastruktur.de`)
  y de que la ruta `/bluebird/:hash` no colisiona con nada ya reservado en su proxy/infraestructura;
  confirmación de cuántos conectores OCPP reales tendrá cada cargador físico nuevo y su numeración
  (hoy el sandbox de pruebas solo emite `connector_number` 1-4; los cargadores nuevos creados desde
  el panel pueden usar cualquier número, pero no correlacionarán con eventos reales hasta que EWH los
  emita de verdad para ese número). **Ampliado el 26/11/2026, ver punto 12: lo más importante que
  falta confirmar con Jorit es si el contrato OCPP puede incluir, en el futuro, un identificador de
  punto de carga/estación además del número de conector.**
- **No se ha tocado la política de emails ni `email-notifications`**: el hash del cargador solo
  viaja como `charge_point_id` (texto libre, igual que `"charger-1"` ya viajaba antes) y como
  `charger_number`/`connector_number` de siempre — no se ha añadido ningún nuevo canal de envío ni
  cambiado ninguna plantilla.
- **(Corregido 26/11/2026, ver punto 12)** El campo `chargers.ocpp_charge_point_id` se ha renombrado
  a `ocpp_charge_point_label` para dejar claro que es una etiqueta libre, no una clave técnica de
  correlación.
- **Hallazgo preexistente, no introducido ahora, no corregido (fuera de alcance):**
  `email_event_mappings` tiene `UNIQUE KEY (event_type, issue_code)`, pero MySQL no considera
  duplicados dos filas con `issue_code = NULL` (NULL nunca es igual a NULL en una restricción única).
  Repetir "Seed demo mapping" varias veces entre sesiones puede dejar más de una fila
  `('started', NULL)`. No rompe el envío (`templateStore.js` usa `LIMIT 1`), pero es ruido de datos;
  si se quiere corregir de raíz habría que sustituir `issue_code NULL` por una cadena vacía/sentinela
  o usar una columna generada — cambio de esquema fuera del alcance pedido ("no rehagas la
  arquitectura").
- `charger_connectors.connector_number` es `TINYINT` (máximo 127). Suficiente para cualquier
  numeración realista de conectores (normalmente 1-4 por cargador físico), pero si en el futuro se
  necesitaran números de conector de 3 cifras habría que ampliar la columna (`SMALLINT`) — no se ha
  hecho ahora por no ser necesario para el caso real actual.
- El borrado real de un hotel (`DELETE /api/admin/hotels/:id`) **no se ha implementado**
  intencionadamente (la petición solo mencionaba crear/editar hoteles, nunca borrarlos); un hotel con
  cargadores no puede borrarse por la restricción `FOREIGN KEY ... ON DELETE RESTRICT`, lo cual es
  coherente con "evita el borrado irreversible".

## 12. Revisión técnica: hash QR vs. identificador OCPP, y conectores repetidos (26/11/2026)

**Contexto:** antes de publicar, se pidió verificar explícitamente que el hash público del QR no se
confundiera con un identificador técnico OCPP, y que dos cargadores distintos con el mismo número de
conector no pudieran cruzar sesiones/correos.

### Hallazgo 1 — el hash del QR NUNCA participaba en la correlación (confirmado, no era un bug activo)

Se revisó `ocpp-consumer/src/correlation.js` (`attemptCorrelation`) y
`email-notifications/src/correlationLookup.js` línea por línea: **ninguno de los dos lee jamás
`trial_sessions.charge_point_id`** (el hash del QR) — la correlación real usa EXCLUSIVAMENTE
`charger_number`/`connector_number`. Es decir, el hash nunca fue (ni es) la clave técnica de
correlación; solo viaja como etiqueta de auditoría/origen de sesión. El riesgo real no era de
lógica, sino de **nombrado confuso**: el campo `chargers.ocpp_charge_point_id` sugería, por su
nombre, que era una clave técnica, cuando en realidad nunca se valida ni se cruza con nada que
llegue por MQTT (el contrato confirmado por Jorit, ver `docs/CONTRACTS.md`, no incluye ningún campo
de punto de carga/estación en absoluto). **Corrección aplicada:** columna y campo de API renombrados
a `ocpp_charge_point_label` (migración `008_clarify_ocpp_identifiers.sql`, solo un `RENAME COLUMN`,
sin pérdida de datos) + comentarios extensos en `backend/src/chargerRoutes.ts`,
`src/pages/BluebirdChargerPage.tsx` y `ocpp-consumer/src/correlation.js` explicando los tres
identificadores distintos (hash público / etiqueta OCPP libre / connector_number técnico).

### Hallazgo 2 — dos cargadores activos podían compartir connector_number sin ninguna salvaguarda (bug real, corregido)

Confirmado: el contrato MQTT actual (`bluebird/plb/charging_sessions/ocpp_manager/+`, payload
`id: "plb_cs_c<1-4>_session"`) es de **un único sitio ("plb") y un número de conector global**, sin
ningún campo adicional que identifique el punto de carga físico. `attemptCorrelation` busca
candidatos únicamente por `charger_number = connectorNumber`: si dos cargadores DIFERENTES (p. ej.
de hoteles distintos) tuvieran ambos un conector activo numerado "1", un evento OCPP real para
"conector 1" sería indistinguible entre ambos, con riesgo real de mezclar encuestas/correos.

**Corrección aplicada (`backend/src/chargerRoutes.ts`, función `assertNoActiveConnectorCollision`):**
se bloquea (HTTP 409) crear, editar o activar un cargador si alguno de sus conectores activos
coincide con el de OTRO cargador ya activo y no archivado. Aplicado en los tres puntos de mutación
(`POST /api/admin/chargers`, `PUT /api/admin/chargers/:id`, `POST
/api/admin/chargers/:id/toggle-active`). Verificado con pruebas reales: crear dos cargadores activos
con el mismo conector se bloquea; desactivar uno permite crear/activar el segundo con el mismo
número; reactivar el primero vuelve a bloquearse mientras el segundo esté activo.

**Qué falta confirmar con Jorit (bloqueante para soportar de verdad "conector 1 de cargador A" y
"conector 1 de cargador B" simultáneamente activos):** el contrato OCPP tendría que incluir, además
del número de conector, un identificador del punto de carga/estación (y, idealmente, soporte para
más de un "sitio" además de "plb"). Sin eso, la única forma segura de operar con conectores
repetidos entre cargadores distintos es la implementada: nunca más de uno activo a la vez por
número de conector. Esto es una limitación del contrato real de EWH, no de este código.

### Hallazgo 3 — límite de prueba real: no se pudo simular tráfico OCPP concurrente de dos cargadores distintos

Se ejecutó una prueba de integración con dos cargadores reales (hashes distintos, mismo número de
conector 60, activados secuencialmente nunca a la vez — ver más abajo) completando encuesta+pago
cada uno: se confirmó que `trial_sessions.charge_point_id` quedó correctamente distinto para cada
sesión (nunca se cruzó), y que la resolución pública (`/api/chargers/public/:hash`) identificó
siempre al cargador correcto. **Limitación explícita, no resuelta:** el simulador local de demo
(Integration Monitor) solo soporta los conectores C1–C4 del sandbox fijo; no fue posible generar un
evento OCPP real/simulado para el conector 60 ni, por tanto, demostrar el comportamiento de
correlación con dos cargadores físicos distintos recibiendo tráfico OCPP concurrente real. Esto NO
se declara como "integración real completada": se declara únicamente que (a) la nueva salvaguarda
impide crear la configuración insegura, y (b) la resolución de hash/sesión nunca se ha cruzado en
las pruebas realizables localmente.


