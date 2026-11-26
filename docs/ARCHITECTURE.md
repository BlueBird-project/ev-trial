# Arquitectura técnica — EV Charging Trial + integración OCPP/MQTT (BlueBird BC7 / EWH)

## Diagrama general

```mermaid
flowchart LR
    subgraph EWH["Sandbox EWH (externo)"]
        OCPP["OCPP Manager\nMQTTS :8883"]
    end

    subgraph Local["Infraestructura propia (Docker)"]
        MB["mqtt-bridge\n(solo lectura hacia EWH)"]
        RMQ["RabbitMQ\ncola: ocpp_manager_events"]
        OC["ocpp-consumer\n(persistencia + correlación + user_events + notificaciones)"]
        DB[(MySQL)]
        BE["backend (Express)"]
        FE["frontend (React)"]
        OldRMQ["RabbitMQ\ncola: eventos_carga (legado)"]
        OldC["consumer-service (legado)"]
    end

    OCPP -- "started/stopped/issue (suscripción)" --> MB
    MB -- "reenvío interno" --> RMQ
    RMQ --> OC
    OC -- "upsert idempotente" --> DB
    BE <--> DB
    FE <--> BE
    OldC --> OldRMQ
    OldRMQ --> OldC
    OldC --> DB
```

`mqtt-bridge` y el pipeline `ocpp-consumer` son **aditivos**: no sustituyen ni modifican la cola `eventos_carga` ni `consumer-service` ya existentes.

## Servicios

| Servicio | Responsabilidad | Estado |
|---|---|---|
| `frontend` | React + Vite, flujo QR → encuesta → pago | Existente, sin cambios de diseño |
| `backend` | API REST (Express), gestión de `trial_sessions` | Existente + 3 endpoints ampliados (Fase 5) |
| `db` (MySQL) | Persistencia relacional | Existente + migraciones aditivas (Fase 2/3/6) |
| `rabbitmq` | Broker interno (ya existente) | Reutilizado, cola nueva añadida |
| `consumer` (legado) | Procesa cola `eventos_carga` | Sin cambios |
| `mqtt-bridge` | Cliente MQTT de solo lectura hacia EWH + reenvío interno | Ampliado (Fase 2) |
| `ocpp-consumer` | Persistencia idempotente, correlación, user_events, notificaciones | Nuevo (Fases 2-6) |
| `email-notifications` | Notificaciones por email al conductor (RAM-only, API interna) | Nuevo (rediseño 2026-11-24) |
| `mosquitto-local` (solo dev) | Broker MQTT local sin TLS para pruebas | Nuevo, solo con `docker-compose.mqtt-local.yml` |
| `mailpit` (solo dev) | Servidor SMTP de pruebas + visor web de correos | Nuevo, solo con `docker-compose.mqtt-local.yml` |

## Flujo de datos OCPP (Fase 2-3)

1. `mqtt-bridge` se suscribe a `bluebird/plb/charging_sessions/ocpp_manager/+` (QoS 1, TLS 1.2+ obligatorio contra el sandbox real).
2. Valida el esquema (`v, id, ts, event, transaction_id, reason?/issue?/info?`) y deduplica en memoria.
3. Reenvía el evento validado a la cola interna `ocpp_manager_events` (RabbitMQ propio — nunca el sandbox).
4. `ocpp-consumer` consume con `prefetch(1)`, persiste en una transacción:
   - `ocpp_events_log`: historial auditable, append-only, de todo lo recibido.
   - `charging_sessions`: estado agregado por `transaction_id` (idempotente, con guardia anti-reordenado).
   - Solo hace `ack` a RabbitMQ **tras** confirmar la transacción en MySQL.
5. Si el evento es `started`, ejecuta la correlación conservadora (ver `CONTRACTS.md` y `PENDING_DECISIONS.md`).

## Notificaciones por email (Fase 6, rediseño 2026-11-24)

Servicio desacoplado **`email-notifications/`**, con responsabilidad única: decidir si procede
enviar un correo al conductor y hacerlo, sin tocar nunca la lógica de persistencia OCPP ni de
`user_events`. Sustituye al módulo anterior `ocpp-consumer/src/notifications/` (nunca conectado al
pipeline real; se deja en el repo como referencia histórica, marcado como deprecado).

```mermaid
flowchart LR
    MB["mqtt-bridge"] -- "publish" --> EX{{"exchange FANOUT\nocpp_manager_events_fanout"}}
    EX --> Q1["cola: ocpp_manager_events"] --> OC["ocpp-consumer\n(persistencia + correlación)"]
    EX --> Q2["cola: ocpp_manager_events_notifications"] --> EN["email-notifications\n(RAM-only contacts)"]
    FE["frontend PaymentPage\n(email opcional + consentimiento)"] -- "POST /api/sessions/:id/email-notification" --> BE["backend"]
    BE -- "POST /internal/contacts\n(X-Internal-Token)" --> EN
    OC -. "lee (solo lectura)" .-> CSL[("charging_session_links\n(correlación conservadora)")]
    EN -. "lee (solo lectura)" .-> CSL
    EN -- "SMTP" --> MP["Mailpit (LOCAL DEMO)\n/ EWH SMTP (futuro, pendiente)"]
```

Puntos clave de diseño:

- **Fanout, no cola compartida**: `mqtt-bridge` publica a un exchange `fanout`
  (`ocpp_manager_events_fanout`), con dos colas duraderas vinculadas (`ocpp_manager_events` para
  `ocpp-consumer`, `ocpp_manager_events_notifications` para `email-notifications`). Así ambos
  servicios reciben **todos** los eventos sin competir por los mismos mensajes.
- **Email EXCLUSIVAMENTE en RAM** (`email-notifications/src/contactStore.js`): dos `Map` en memoria
  del proceso (`pendingContacts` keyed por encuesta, `activeSessions` keyed por `transaction_id`).
  Nada sobrevive a un reinicio del proceso (comportamiento esperado, ver `docs/PENDING_DECISIONS.md`).
- **Reutiliza la correlación conservadora existente** (`charging_session_links`, solo lectura): solo
  envía un correo cuando el estado es `suggested` (candidato único, no ambiguo) o `confirmed`. Nunca
  sobre `ambiguous`/`none`/`unmatched`.
- **Condición de carrera entre consumidores del fanout**: como `ocpp-consumer` y `email-notifications`
  procesan el mismo mensaje en paralelo, la fila de correlación puede no estar escrita todavía cuando
  `email-notifications` la consulta. Mitigado con un reintento acotado (hasta 6 intentos, 400 ms de
  espera) antes de marcar `skipped_no_link`. Detectado y corregido durante la validación E2E del
  24/11/2026 (ver `docs/PENDING_DECISIONS.md` si se requiere un diseño más robusto en el futuro, p. ej.
  que `ocpp-consumer` publique un evento secundario "correlación resuelta").
- **Condición de carrera contacto↔evento**: cubierta en ambas direcciones — `handleStarted` reintenta
  la correlación si el contacto llega después del evento `started`; `tryCatchUpAfterRegistration`
  (disparado al registrar un contacto) detecta si `started` ya ocurrió y envía el welcome de inmediato.
- **Outbox de metadatos reutilizado**: `driver_notifications_outbox` (ya existente desde la Fase 6
  original) solo almacena `transaction_id`/tipo/estado — nunca la dirección de email. Permite
  deduplicar reenvíos del mismo evento sin guardar PII.
- **SMTP por entorno**: `EMAIL_DRY_RUN=true` (sin SMTP) en `docker-compose.yml` (sandbox/producción);
  Mailpit (`docker-compose.mqtt-local.yml`) en LOCAL DEMO. Nunca credenciales reales de EWH todavía
  (pendiente, ver `PENDING_DECISIONS.md`).

## Separación de entornos

- `docker-compose.yml`: configuración por defecto, apunta al **sandbox real** de EWH (TLS obligatorio).
- `docker-compose.mqtt-local.yml`: *override* que añade `mosquitto-local` y reconfigura `mqtt-bridge` para apuntar a él (sin TLS, solo variables no sensibles, nunca credenciales reales). Se activa explícitamente con `-f`.
- No existe (todavía) una configuración de "producción" distinta: desplegar en la infraestructura de EWH requiere validar con ellos la topología real (ver `PENDING_DECISIONS.md`).

## Requisitos estimados (entorno de desarrollo/pruebas, Docker v1)

| Recurso | Estimación |
|---|---|
| CPU | 2 vCPU (picos breves durante builds) |
| RAM | ~2–3 GB en reposo con los 9 contenedores (MySQL y RabbitMQ son los más pesados) |
| Disco | ~2 GB de imágenes + volumen de MySQL (crece con el uso) |

Estas cifras son estimaciones de desarrollo local, **no** un dimensionamiento validado para producción en EWH.
