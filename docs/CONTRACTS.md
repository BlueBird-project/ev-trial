# Contratos MQTT (BlueBird BC7 / EWH)

## 1. Suscripción — eventos del OCPP Manager (CONFIRMADO por Jorit)

- **Broker:** `sndbx.ewhindelang.de:8883` (hostname corregido el 2026-11-17; el anterior `sandbox.ewhindelang.de` no resolvía).
- **Protocolo:** MQTTS, MQTT 3.1.1, TLS 1.2+, validación de certificados activa.
- **Usuario:** `ui` (contraseña vía Docker Secret, nunca en claro).
- **QoS:** 1.
- **Topic:** `bluebird/plb/charging_sessions/ocpp_manager/+`

### Esquema del payload

```json
{
  "v": 1,
  "id": "plb_cs_c1_session",
  "ts": "2026-09-23T10:55:40Z",
  "event": "started",
  "transaction_id": 4711,
  "reason": "opcional, solo en stopped",
  "issue": "opcional, solo en issue",
  "info": "opcional, solo en issue"
}
```

- `id`: `plb_cs_c<1-4>_session` — identifica el conector (C1–C4).
- `event`: `started` | `stopped` | `issue`. **`issue` NO implica necesariamente fin de sesión** (confirmado como principio de diseño; el estado final exacto ante un `issue` sigue pendiente de confirmar con Jorit, ver `PENDING_DECISIONS.md`).
- `transaction_id`: entero, identificador único de la transacción OCPP real.

Implementado en: `mqtt-bridge/src/validator.js`.

## 2. Publicación — `user_events` (CONFIRMADO por Jorit, campos documentados)

- **Topic:** `bluebird/plb/user_events/ui/plb_cs_c<n>_ui_event`
- **Campos:** `v`, `id`, `ts`, `transaction_id`, `skip`, `group`, `identity`, `framing`, `flex`, `soc`, `capacity`.
- **Valores válidos de `flex`:** `noflex` | `flex_12h` | `flex_24h` (NUNCA usar el esquema provisional anterior `preference: flexible_24h`).

```json
{
  "v": 1,
  "id": "plb_cs_c1_session",
  "ts": "2026-11-17T10:00:00Z",
  "transaction_id": 4711,
  "skip": false,
  "group": "green_assigned",
  "identity": "growth",
  "framing": "promotion",
  "flex": "flex_24h",
  "soc": 55,
  "capacity": 64
}
```

**⚠️ Pendiente de confirmar con Jorit:** la obligatoriedad exacta de cada campo opcional no está documentada en el texto recibido. Esta implementación asume que solo `v`, `id`, `ts`, `transaction_id` y `flex` son obligatorios; el resto son opcionales/nullable. Ver `PENDING_DECISIONS.md`.

**Corrección de auditoría (2026-11-19):** `ts` se construye SIEMPRE a partir de `trial_sessions.survey_submitted_at` (momento real, fijado por el servidor, en que el conductor envió la encuesta), nunca a partir del instante en que se construye el paquete. `buildUserEventPayload` ahora **exige `ts` explícito** y lanza un error si falta, en vez de usar "ahora" por defecto. El momento del escaneo del QR se guarda aparte, en `trial_sessions.qr_scanned_at`, y no se usa para `ts`.

Implementado en: `ocpp-consumer/src/userEvents/schema.js` y `builder.js` (con pruebas unitarias en `ocpp-consumer/test/userEvents.test.js`), y `ocpp-consumer/src/userEvents/fromTrialSession.js` (mapeo `trial_sessions` → payload, con pruebas en `test/fromTrialSession.test.js`).

**Estado de la publicación real:** NO habilitada. Solo se permite publicar manualmente hacia `mosquitto-local` (`ocpp-consumer/src/userEvents/publishPending.js`, requiere `USER_EVENTS_ALLOW_PUBLISH=true` explícito). Existe una salvaguarda de código que rechaza cualquier intento de apuntar al host real del sandbox. La construcción del payload solo ocurre tras una **confirmación controlada** (`ocpp-consumer/src/admin/confirmLink.js`, script manual de operador): nunca se construye ni encola un `user_event` a partir de un vínculo `suggested` o `ambiguous` sin confirmar.

## 3. Convención de identificadores de conector

| Contexto | Formato | Ejemplo |
|---|---|---|
| QR / frontend / `trial_sessions.charger_number` | `charger-N` (N=1-4) | `charger-1` |
| OCPP Manager (`id` del contrato) | `plb_cs_c<N>_session` | `plb_cs_c1_session` |
| `user_events` (topic) | `plb_cs_c<N>_ui_event` | `plb_cs_c1_ui_event` |

El mapeo numérico (`N`) es el mismo en los tres formatos; la conversión está centralizada en `mqtt-bridge/src/validator.js` (regex `plb_cs_c([1-4])_session`) y `ocpp-consumer/src/userEvents/builder.js`.
