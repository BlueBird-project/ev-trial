# Arreglo de flujo: Randomización automática en GeneralInformationPage

## Caso faltante

Al pulsar [WEITER] en `GeneralInformationPage`, el sistema debe asignar aleatoriamente al usuario a uno de dos caminos:

- **Camino A**: → `IdentityQuestionPage` (`/identity`)
- **Camino B**: → `MessagePage` (`/message/:variant/:sessionId`) con variant aleatorio (green | tech)

El usuario no elige; el sistema decide automáticamente.

## Flujo actual

```
GeneralInformationPage
  └── [WEITER] → siempre /identity
```

## Flujo deseado

```
GeneralInformationPage
  └── [WEITER] → randomización:
        ├── 50% → /identity (IdentityQuestionPage)
        └── 50% → /message/:variant/:sessionId
                    ├── 50% green
                    └── 50% tech
```

## Cambios necesarios

### 1. GeneralInformationPage.tsx

- Modificar `handleWeiter()` para que al pulsar:
  1. Genere un random para decidir camino (A o B)
  2. **Camino A**: navegar a `/identity` (sin cambios respecto a ahora)
  3. **Camino B**:
     - Elegir variant aleatorio: `green` o `tech`
     - Llamar a `POST /api/sessions/create` con `{ chargePointId, identity_type: 'skipped' }`
     - Guardar en `sessionStorage`: sessionId, chargePointId, experimentalGroup, messageShown
     - Navegar a `/message/${variant}/${sessionId}`

### 2. Backend (server.ts)

- Sin cambios: ya acepta `identity_type` opcional.

### 3. MessagePage.tsx

- Sin cambios: ya funciona con cualquier origin.

### 4. Rutas (App.tsx)

- Sin cambios.

## Resumen de impacto

| Archivo | Cambio |
|---------|--------|
| `src/pages/GeneralInformationPage.tsx` | Modificar `handleWeiter` con lógica de randomización |
| Resto de archivos | Sin cambios |
