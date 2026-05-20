# QR Codes por Cargador - Plan de Implementación

## Contexto

En producción habrá **4 cargadores físicos**, cada uno con su propio código QR.
Cuando un usuario escanea el QR de un cargador, la app debe registrar el número de cargador (1–4) en la sesión y persistirlo en base de datos al finalizar el pago.

## Estado Actual

- La ruta `/qr/:chargePointId` ya recibe un identificador del punto de carga.
- `QRHandler.tsx` almacena `chargePointId` en `sessionStorage` y lo envía al backend en `POST /api/sessions/create`.
- La tabla `trial_sessions` tiene columna `charge_point_id` (VARCHAR).
- El endpoint de pago (`POST /api/sessions/:sessionId/payment`) **no** guarda nada en BBDD actualmente.

## Cambios Necesarios

### 1. Definir los 4 QR codes

Cada QR apuntará a una URL con el número de cargador:

| Cargador | URL del QR                        |
|----------|-----------------------------------|
| 1        | `https://<dominio>/qr/charger-1`  |
| 2        | `https://<dominio>/qr/charger-2`  |
| 3        | `https://<dominio>/qr/charger-3`  |
| 4        | `https://<dominio>/qr/charger-4`  |

El `chargePointId` pasará a tener el formato `charger-{1|2|3|4}`.

### 2. Frontend – `QRHandler.tsx`

- Extraer el número de cargador del `chargePointId` recibido por parámetro (ej: `charger-2` → `2`).
- Guardar `chargerNumber` en `sessionStorage` además de `chargePointId`.
- Validar que el número sea 1–4; si no, mostrar error.

### 3. Frontend – `PaymentPage.tsx`

- Al confirmar el pago, leer `chargerNumber` de `sessionStorage`.
- Incluir `chargerNumber` en el body del `POST /api/sessions/:sessionId/payment`.

### 4. Backend – `POST /api/sessions/create`

- Validar que `chargePointId` siga el formato esperado (`charger-1` a `charger-4`).
- Extraer y almacenar el `charger_number` al crear la sesión en `trial_sessions`.

### 5. Backend – `POST /api/sessions/:sessionId/payment`

- Recibir `chargerNumber` en el body.
- Al guardar el pago, hacer `UPDATE trial_sessions SET charger_number = ? WHERE session_id = ?`.

### 6. Base de Datos – `init.sql`

- Añadir columna `charger_number` (TINYINT, nullable) a la tabla `trial_sessions`.

```sql
ALTER TABLE trial_sessions ADD COLUMN charger_number TINYINT DEFAULT NULL;
```

## Flujo Completo

```
Usuario escanea QR del cargador 3
        │
        ▼
GET /qr/charger-3
        │
        ▼
QRHandler: extrae chargerNumber=3, guarda en sessionStorage
        │
        ▼
POST /api/sessions/create { chargePointId: "charger-3" }
  → Backend valida formato, crea sesión con charge_point_id="charger-3"
  → INSERT trial_sessions (..., charge_point_id="charger-3")
        │
        ▼
  ... flujo normal (mensaje, SOC, etc.) ...
        │
        ▼
PaymentPage: lee chargerNumber=3 de sessionStorage
        │
        ▼
POST /api/sessions/:sessionId/payment { paymentMethod, status, chargerNumber: 3 }
  → Backend hace UPDATE trial_sessions SET charger_number=3 WHERE session_id=?
        │
        ▼
Charging Success ✅
```

## 7. Generación de imágenes QR – `QR_CODE_GEN/`

Carpeta independiente con un script Node.js que genera las 4 imágenes PNG dinámicamente.

### Uso

```bash
cd QR_CODE_GEN
npm install
node generate-qr.js <BASE_URL>
```

Ejemplo:
```bash
node generate-qr.js https://192.168.1.50:5173
node generate-qr.js https://ev-trial.example.com
```

Genera en `QR_CODE_GEN/output/`:
- `charger-1.png` → `<BASE_URL>/qr/charger-1`
- `charger-2.png` → `<BASE_URL>/qr/charger-2`
- `charger-3.png` → `<BASE_URL>/qr/charger-3`
- `charger-4.png` → `<BASE_URL>/qr/charger-4`

## Resumen de Archivos a Modificar

| Archivo                         | Cambio                                                      |
|---------------------------------|-------------------------------------------------------------|
| `backend/init.sql`              | Añadir columna `charger_number` a `trial_sessions`          |
| `backend/src/server.ts`         | Validar chargePointId en create; guardar charger_number en payment |
| `src/pages/QRHandler.tsx`       | Extraer y guardar `chargerNumber` en sessionStorage         |
| `src/pages/PaymentPage.tsx`     | Enviar `chargerNumber` en el POST de pago                   |
| `QR_CODE_GEN/generate-qr.js`   | **Nuevo** – Script para generar las 4 imágenes QR           |
| `QR_CODE_GEN/package.json`      | **Nuevo** – Dependencia `qrcode`                            |
