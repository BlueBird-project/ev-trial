# Guía de operación — instalación, configuración, pruebas y despliegue

## 1. Requisitos previos

- Docker Desktop (con WSL2 backend en Windows) y Docker Compose v2+.
- Puertos libres en el host: `5173`, `3001`, `3307`, `5672`, `15672`, `1883` (solo si se usa el entorno local de pruebas MQTT).

## 2. Arranque — entorno "sandbox real" (por defecto)

```powershell
# Requiere mqtt-bridge/secrets/mqtt_sandbox_password.txt ya creado (ver sección 4)
docker compose up -d --build
```

Esto levanta: `db`, `rabbitmq`, `backend`, `consumer`, `frontend`, `mqtt-bridge` (apuntando al sandbox real de EWH, TLS obligatorio) y `ocpp-consumer`.

## 3. Arranque — entorno LOCAL de pruebas (sin tocar el sandbox real)

```powershell
docker compose -f docker-compose.yml -f docker-compose.mqtt-local.yml up -d --no-deps --build mosquitto-local mqtt-bridge ocpp-consumer
```

Esto añade `mosquitto-local` (sin TLS, solo accesible en `127.0.0.1:1883`) y reconfigura `mqtt-bridge` para conectarse a él en vez de al sandbox real.

## 4. Gestión de secretos

- La contraseña del sandbox MQTT va en `mqtt-bridge/secrets/mqtt_sandbox_password.txt` (ignorado por Git en dos niveles: `.gitignore` raíz y `mqtt-bridge/.gitignore`). Se monta como Docker Secret (`/run/secrets/mqtt_sandbox_password`), nunca como variable de entorno en claro.
- Si en el futuro se configuran credenciales SMTP reales (Fase 6), deben seguir el mismo patrón (Docker Secret o archivo local no versionado) — **no** añadirlas como variables de entorno en claro en `docker-compose.yml`.
- Las contraseñas de MySQL/RabbitMQ actuales (`rootpassword123`, `guest/guest`) ya estaban en texto plano en el `docker-compose.yml` original del proyecto; no se ha corregido este punto preexistente por estar fuera del alcance de esta fase, pero queda documentado como riesgo conocido.

## 5. Migraciones de base de datos

Ubicadas en `backend/migrations/`, numeradas y **idempotentes** (usan procedimientos que comprueban `INFORMATION_SCHEMA` antes de alterar, o `CREATE TABLE IF NOT EXISTS`). Se aplican automáticamente en bases de datos nuevas (montadas en `/docker-entrypoint-initdb.d/` junto a `init.sql`). Para aplicarlas manualmente sobre una base de datos **ya existente**:

```powershell
Get-Content .\backend\migrations\001_ocpp_integration.sql -Raw | docker exec -i ev_trial_mysql mysql -uroot -prootpassword123
Get-Content .\backend\migrations\002_ocpp_correlation_fix.sql -Raw | docker exec -i ev_trial_mysql mysql -uroot -prootpassword123
Get-Content .\backend\migrations\003_notifications_status.sql -Raw | docker exec -i ev_trial_mysql mysql -uroot -prootpassword123
Get-Content .\backend\migrations\004_timestamp_semantics.sql -Raw | docker exec -i ev_trial_mysql mysql -uroot -prootpassword123
```

Pueden ejecutarse varias veces sin riesgo (verificado en esta fase).

## 5bis. Confirmación controlada de un vínculo encuesta↔transacción

Nunca es automática (ver `PENDING_DECISIONS.md`, OP-38). Un operador debe ejecutar:

```powershell
docker exec ev_trial_ocpp_consumer node src/admin/confirmLink.js --transaction=<id> --confirmedBy=<usuario> [--trialSession=<id>]
```

`--trialSession` es obligatorio solo si el vínculo está `ambiguous` (hay que indicar explícitamente cuál de los candidatos es el correcto). Tras confirmar, construye y encola automáticamente el `user_event` correspondiente (sin publicarlo todavía).

## 6. Pruebas

### Unitarias (sin Docker)
```powershell
cd ocpp-consumer
node --test
```

### Simulador manual (requiere el entorno LOCAL levantado, sección 3)
```powershell
cd mqtt-bridge/simulator
node simulate.js normal      # started/issue/stopped en C1-C4
node simulate.js duplicate   # evento duplicado exacto
node simulate.js malformed   # JSON inválido
node simulate.js unexpected  # evento desconocido / campo ausente
```

### E2E automatizadas (Fase 8, requiere el entorno LOCAL levantado)
```powershell
cd scripts
npm install
node e2e-test.js
```

## 7. Logs y estado de salud

```powershell
docker logs -f ev_trial_mqtt_bridge
docker logs -f ev_trial_ocpp_consumer
docker inspect --format='{{json .State.Health}}' ev_trial_mqtt_bridge
docker inspect --format='{{json .State.Health}}' ev_trial_ocpp_consumer
```

Ningún log de estos servicios imprime contraseñas, tokens ni payloads completos (solo campos estructurados: topic, tipo de evento, conector, transaction_id, timestamp).

## 8. Detener el entorno

```powershell
docker compose -f docker-compose.yml -f docker-compose.mqtt-local.yml down
```

(usar `down -v` solo si se desea además borrar el volumen de MySQL — operación destructiva, usar con cuidado).

## 9. Despliegue en EWH

Ver limitaciones y preguntas abiertas en `docs/PENDING_DECISIONS.md` — no se asume que EWH vaya a reutilizar esta misma topología de Docker Compose sin validación previa.
