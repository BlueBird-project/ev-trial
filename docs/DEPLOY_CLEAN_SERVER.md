# Despliegue en un servidor limpio (sin asumir nada preexistente)

Esta guía asume una máquina **nueva**, sin imágenes construidas, sin volúmenes de Docker, sin archivos `.env` ni secretos previos.

## 1. Requisitos del servidor

- Docker Engine + Docker Compose v2+.
- Acceso de red saliente hacia `sndbx.ewhindelang.de:8883` (TLS) si se va a usar el sandbox real.
- Puertos a exponer según necesidad: `5173` (frontend), `3001` (backend), `3307` (MySQL, solo si se necesita acceso externo), `5672`/`15672` (RabbitMQ, solo si se necesita acceso externo).
- **No** se requiere el puerto `1883` en un despliegue real (solo se usa en el entorno local de pruebas MQTT).

## 2. Clonar el repositorio

```bash
git clone <url-del-repositorio>
cd ev-trial-demo
```

## 3. Crear el secreto del sandbox MQTT (obligatorio para `mqtt-bridge`)

```bash
mkdir -p mqtt-bridge/secrets
# Pegar la contraseña real proporcionada por Jorit (una sola línea, sin comillas):
nano mqtt-bridge/secrets/mqtt_sandbox_password.txt
```

Este archivo **no** existe en el repositorio (está en `.gitignore`) y debe crearse manualmente en cada servidor donde se despliegue.

## 4. (Opcional) Configurar notificaciones SMTP reales

Por defecto, `EMAIL_DRY_RUN=true` (no se envía ningún correo real). Si se decide activar el envío real:

- Definir `EMAIL_DRY_RUN=false` y las variables `SMTP_*` en `docker-compose.yml` (o, preferiblemente, migrarlas a un archivo de secretos/Docker Secret, no dejarlas en texto plano).
- **No existen credenciales SMTP por defecto** — deben ser proporcionadas y no se inventan en esta guía.

## 5. Arrancar el stack completo

```bash
docker compose up -d --build
```

En un servidor limpio, MySQL arranca con un volumen vacío, por lo que `init.sql` y **todas** las migraciones (`backend/migrations/00*.sql`) se ejecutan automáticamente en orden (montadas como `/docker-entrypoint-initdb.d/00N_*.sql`). No hace falta ejecutar nada manualmente.

## 6. Verificar el despliegue

```bash
docker compose ps
docker logs ev_trial_mqtt_bridge     # debe mostrar conexión TLS establecida y suscripción correcta
docker logs ev_trial_ocpp_consumer   # debe mostrar "conectado y consumiendo"
docker inspect --format='{{json .State.Health}}' ev_trial_mqtt_bridge
docker inspect --format='{{json .State.Health}}' ev_trial_ocpp_consumer
```

## 7. Qué NO asumir

- No asumir que existen datos previos en `trial_sessions`/`charging_sessions` — un servidor limpio empieza con las tablas vacías.
- No asumir que EWH va a desplegar estos mismos contenedores en su infraestructura: lo único que EWH necesita proveer es acceso a su broker MQTT (host, puerto, usuario, contraseña, topics) — el resto de la aplicación (frontend, backend, MySQL, RabbitMQ, mqtt-bridge, ocpp-consumer) se despliega y opera en nuestra propia infraestructura.
- No asumir que las contraseñas de desarrollo (`rootpassword123`, `guest`/`guest`) son aptas para producción — ver limitaciones de seguridad en `docs/PENDING_DECISIONS.md` y en el informe de auditoría.

## 8. Diferencias local / sandbox / producción

| | Local (`docker-compose.mqtt-local.yml`) | Sandbox (por defecto, `docker-compose.yml`) | Producción (no definida aún) |
|---|---|---|---|
| Broker MQTT | `mosquitto-local`, sin TLS, sin credenciales | `sndbx.ewhindelang.de`, TLS 1.2+, usuario `ui` + secreto | Pendiente de validar con EWH |
| Publicación `user_events` | Permitida manualmente (`USER_EVENTS_ALLOW_PUBLISH=true`) hacia `mosquitto-local` | **Bloqueada estructuralmente** (salvaguarda de código) | No habilitada; requiere decisión explícita |
| Notificaciones email | Dry-run | Dry-run (sin credenciales SMTP) | Pendiente de credenciales reales |
| Credenciales MySQL/RabbitMQ | Texto plano en `docker-compose.yml` (conocido, documentado) | Igual (sin cambios en esta auditoría) | Deben rotarse y gestionarse vía secretos antes de producción |
