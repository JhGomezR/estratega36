# Blueprint — Módulo de Mensajería (SMS) · Estratega 360

> Generado con la metodología **The Architect** (modo brownfield, archivo único).
> **Diseño, no código.** Una instancia de build lo ejecuta por pasos.
> Decisiones tomadas: **(1)** Solo SMS en esta fase (WhatsApp = fase 2). **(2)** Cuenta
> **única de plataforma** en Inalambria Express + **cupos por plan** contados por nosotros.
> **(3)** Blueprint primero.

---

## 1. Visión general

### Estado actual
- No existe mensajería saliente (verificado: sin rastro de SMS/WhatsApp/proveedor en `src/`).
- Plan (`src/lib/types.ts` → `Plan`) ya tiene límites denormalizados (`maxUsers`, `maxRoles`, `maxCampaigns`) y el patrón de cumplimiento vive en `src/firebase/plan-limits.ts`.
- Secretos: patrón establecido en `src/ai/flows/geocode-address.ts` (Secret Manager en prod, `process.env` en dev).
- `Voter` ya tiene `phone?`, `latitude?/longitude?`, `cityId`, `departmentId`, `sector?`, `status` → base para destinatarios y geocerca.

### Estado objetivo
Un módulo **Mensajería** con submódulos:
- **SMS** — envío masivo, personalizado (plantillas `{{var}}`) y programado.
- **SMS geolocalizado** — mismo envío, pero el **destinatario se filtra por zona** (ciudad/depto/sector o radio alrededor de un punto). No es otra API: es selección de destinatarios sobre el SMS.
- **(Fase 2) WhatsApp automatizado (IA)** — fuera de este blueprint; se deja el modelo extensible.

Dos superficies:
- **Cliente (tenant):** componer y enviar a sus votantes, ver cupo restante e historial.
- **Administración (Control Plane):** definir el **cupo de SMS por plan**, ver saldo global de Inalambria, uso por tenant y estado de la integración.

### Principio de costo/aislamiento (clave)
La cuenta de Inalambria es **única de plataforma**, así que su `/balance` y `/history` son **globales** (todos los tenants mezclados). Por eso **el cupo por tenant lo contamos nosotros** con un contador propio por mes; Inalambria no puede separarlo por tenant.

---

## 2. No-goals (explícito)

| Fuera de alcance | Razón |
|---|---|
| WhatsApp automatizado (IA) | Fase 2; proveedor aún no definido |
| Cuenta de Inalambria por tenant | Se eligió cuenta única de plataforma |
| Gestor de medios / biblioteca / miniserie IA | Se hacen con herramientas externas |
| Cobro automático del consumo real al tenant | Esta fase solo **controla cupo**; la conciliación de dinero es aparte |

---

## 3. Delta de datos

### Nuevos / modificados (Control Plane — base `(default)`)
- **`Plan`** (modificar): añadir `maxSmsPerMonth?: number` (0/ausente = ilimitado, igual que los otros límites). Opcional `smsEnabled?` derivable de módulos.
- **`Tenant`** (modificar): denormalizar `maxSmsPerMonth?` al aprovisionar/cambiar de plan (igual que `maxUsers`), para hacer cumplir el cupo sin leer `plans`.
- **`APP_MODULES`** (modificar): nuevo módulo de plan `messaging_sms` (grupo nuevo **"Comunicación"**).
- **Config de integración**: un doc `(default)/integrations/inalambria` con: `apiKeyCipher` (**API key cifrada en reposo**, AES-256-GCM — nunca en claro), `apiKeyLast4` (para mostrar enmascarada), `configured`, sender por defecto, país por defecto, **`geofenceRadiusKm`** (radio de geocerca, lo fija administración), fecha de última verificación. La llave maestra de cifrado vive en env/Secret Manager (`MESSAGING_ENC_KEY`), no en Firestore.

### Nuevos (base por tenant — `tenant-{id}`)
- **Colección `smsMessages`** (historial propio del tenant): contenido/plantilla, nº destinatarios, nº mensajes estimado, nº real (conciliado), tipo (`immediate`/`scheduled`), `scheduledAt?`, `jobId` de Inalambria, `consumptionId?`, estado (`queued|processing|sent|failed|cancelled`), filtro de audiencia usado, `createdByUid`, timestamps.
- **Doc contador `messaging/usage-YYYY-MM`** (o `messaging/usage` con mapa por mes): `{ smsReserved, smsSent }` del periodo. Fuente del **cupo**.

### Permisos
- **RBAC tenant** (`permissionGroups` en `types.ts`): nuevo grupo `message: ["read","create"]` (enviar = `create`). Mapear en `PERMISSION_GROUP_MODULES`: `message: ['messaging_sms']`.
- **Control Plane** (`platformPermissionGroups`): nuevo grupo `messaging: ["read","update"]` (ver uso global, fijar cupos, estado de integración).

---

## 4. Diseño de API / integración Inalambria

Base: `https://api.inalambria.express/v1` · Auth: `Authorization: Bearer <API_KEY>` · **solo servidor**.

| Acción nuestra | Endpoint Inalambria | Notas |
|---|---|---|
| Envío masivo (mismo texto) | `POST /messages/send` | `content`, `recipients[]` E.164, `scheduledAt?`, `async:true` |
| Envío personalizado | `POST /messages/send/template` | `pattern` con `{{var}}`, `recipients[].variables` desde campos del `Voter` |
| Envío de varias piezas | `POST /messages/send/batch` | Para segmentos distintos en una llamada |
| Estado de job | `GET /messages/job/{jobId}` | Conciliación: `status`, `nMessages`, `consumptionId`, `errorCode` |
| Saldo global | `GET /messages/balance` | Panel admin (global, no por tenant) |
| Historial global | `GET /messages/history` | Panel admin |

Reglas de integración:
- **Modo async** (`async:true`) por defecto → responde `202` con `jobId`; sin rate limit. Guardamos el `jobId` y conciliamos estado después.
- **E.164 obligatorio** (`+57...`); validar/normalizar teléfonos del votante antes de enviar; descartar inválidos y reportarlos.
- Mapear errores del catálogo a mensajes claros: `INSUFFICIENT_BALANCE` (saldo plataforma), `FRAUD_DETECTED`, `BILLING_VALIDATION_FAILED` (horas restringidas), `INVALID_PHONE_NUMBER`, `RATE_LIMIT_EXCEEDED`.
- `flashSms` opcional expuesto como casilla.

### Interfaces que se mantienen fijas
- Contrato de `Plan`/`Tenant` existente (solo se **añaden** campos opcionales; nada se renombra ni se mueve).
- Patrón de Server Actions como único punto de acceso (Admin SDK) — se respeta.

---

## 5. Delta de estructura (archivos a crear/modificar — nombrados, sin código aquí)

```
src/lib/types.ts                         (MOD) Plan.maxSmsPerMonth, Tenant.maxSmsPerMonth,
                                               APP_MODULES += messaging_sms (grupo Comunicación),
                                               permissionGroups += message, platformPermissionGroups += messaging,
                                               PERMISSION_GROUP_MODULES += message,
                                               tipos SmsMessage / MessagingUsage / InalambriaConfig
src/lib/inalambria.ts                    (NEW) cliente servidor: send / sendTemplate / job / balance / history
src/lib/crypto.ts                        (NEW) AES-256-GCM encrypt/decrypt con MESSAGING_ENC_KEY (cifra la API key)
src/lib/sms-segments.ts                  (NEW) util pura: cuenta caracteres y nº de SMS (GSM-7 160/153, Unicode 70/67)
src/components/messaging/geo-picker.tsx  (NEW) cliente: mapa para marcar el punto (lat/lng); radio viene de admin
src/firebase/plan-limits.ts              (MOD) assertWithinSmsQuota(ctx, estimated)
src/app/messaging/page.tsx               (NEW) cliente: componer/enviar + cupo restante
src/app/messaging/history/page.tsx       (NEW) cliente: historial propio
src/app/messaging/actions.ts             (NEW) Server Actions: sendSms, sendGeoSms, listMyMessages, estimate
src/app/admin/messaging/page.tsx         (NEW) admin: estado integración, saldo global, uso por tenant
src/app/admin/messaging/actions.ts       (NEW) admin: setPlanSmsQuota (vía plan), getUsageByTenant, testConnection, getBalance
src/app/admin/plans/…                     (MOD) editor de plan: campo "SMS por mes"
src/app/api/cron/sms-reconcile/route.ts  (NEW) concilia jobs pendientes → actualiza estado y contador real
src/components/layout/nav-config.ts       (MOD) entrada "Mensajería" (gated por módulo messaging_sms + permiso)
src/app/admin/layout.tsx                  (MOD) entrada admin "Mensajería" (gated por messaging:read)
```

---

## 6. Flujos

### Envío (cliente)
1. Selecciona audiencia: todos / por campaña / por ciudad-depto / por sector / **geocerca** (el cliente marca el **punto en el mapa** → lat/lng; el **radio km lo fija administración** vía `geofenceRadiusKm`; se incluyen los votantes con `Voter.latitude/longitude` dentro del radio).
2. Escribe mensaje (texto o plantilla `{{nombre}}`) con **contador de caracteres y de SMS en vivo** (GSM-7 160/153, Unicode 70/67), elige inmediato o programado (`scheduledAt`), flash opcional.
3. El servidor **estima** nº de mensajes (nº destinatarios con teléfono válido) y muestra **cupo restante**.
4. `assertWithinSmsQuota`: si `usado + estimado > maxSmsPerMonth` → bloquea con mensaje claro.
5. **Reserva** el estimado en el contador del mes, llama a Inalambria (`async`), guarda `smsMessages` (estado `queued` + `jobId`), responde al usuario.
6. Auditoría: `logAudit('sms_sent', { count, audience })` (trazabilidad, sin PII masiva).

### Conciliación (cron `sms-reconcile`)
- Toma `smsMessages` pendientes, consulta `GET /messages/job/{jobId}`, actualiza estado y **ajusta el contador** con `nMessages` real (libera reserva si falló/cancelado). Registra `logSystem` en éxito/fallo (patrón del cron de billing).

### Programado
- `scheduledAt` se envía a Inalambria; la **reserva de cupo** se hace al programar (evita sobreventa); se libera si se cancela.

### Admin
- Define `maxSmsPerMonth` por plan (se denormaliza al tenant al aprovisionar/cambiar plan).
- Ve saldo global (`/balance`), historial global (`/history`) y **tabla de uso por tenant** (nuestros contadores).
- Prueba de conexión (`testConnection`) y estado de la integración.

---

## 7. Seguridad

- **API key capturada desde la UI de administración** y **cifrada en reposo** (AES-256-GCM) antes de guardarse en `(default)/integrations/inalambria.apiKeyCipher`. Se **descifra solo en el servidor** al momento de enviar. La **llave maestra** (`MESSAGING_ENC_KEY`) vive en env/Secret Manager, **fuera** de Firestore. La UI solo muestra `•••• last4` + estado; **nunca** se devuelve la key en claro al cliente ni se expone como `NEXT_PUBLIC_*`.
- Envíos **solo** vía Server Actions con **permiso** (`message:create`) + **gating de módulo** (`messaging_sms` en el plan) + **cupo**.
- Validación/normalización E.164; descартe de teléfonos inválidos.
- Auditoría de cada envío (quién, cuántos, qué audiencia) en el log central.
- Respeto a límites y validaciones de Inalambria (fraude, horas de cobro, saldo).

---

## 8. Orden de build (incremental · un commit por paso)

| # | Paso | Done when (observable) | Verify |
|---|---|---|---|
| 1 | Modelo + permisos + módulo + cliente Inalambria + lector de secreto (sin UI) | `tsc` pasa; tipos `SmsMessage`/`InalambriaConfig` existen; `assertWithinSmsQuota` definido | `npm run typecheck` · `npm test` |
| 2 | Admin: cupo SMS en editor de plan + denormalización a tenant | Admin puede fijar "SMS por mes"; se copia al tenant al cambiar plan | typecheck + prueba de `tenants/actions` |
| 3 | Cliente: envío inmediato (audiencia: todos/campaña) + cupo + historial | Un envío real descuenta cupo y aparece en historial con `jobId` | typecheck + smoke manual |
| 4 | Plantillas `{{var}}` + programado (`scheduledAt`) + flash | Envío personalizado y programado funcionan | typecheck |
| 5 | SMS geolocalizado (filtro ciudad/sector/radio) | Enviar solo a votantes dentro de la zona | typecheck |
| 6 | Cron de conciliación + contador real | Estado y nº real se actualizan desde `/job/{id}` | typecheck + prueba del handler |
| 7 | Panel admin: saldo global + uso por tenant | Admin ve balance y consumo por tenant | typecheck |

---

## 9. Rollback

- Todo es **aditivo**: campos opcionales en `Plan`/`Tenant`, colecciones nuevas, módulo de plan nuevo.
- **Feature-flag natural**: si `messaging_sms` no está en el plan, el módulo no aparece (sidebar + permisos lo ocultan) → apagar = quitar el módulo del plan.
- Quitar del todo = ocultar entradas de nav + detener el cron `sms-reconcile`. Sin migración de datos existentes.

---

## 10. Puntos resueltos

1. **Captura de la API key** → **desde la UI de administración**, cifrada en reposo (§7). ✔
2. **Reserva de cupo** → **reservar** al enviar/programar (evita sobreventa). ✔
3. **Segmentos de SMS** → el formulario muestra **contador de caracteres y de SMS en vivo** (`sms-segments.ts`); el nº real lo confirma la conciliación. ✔
4. **Geocerca** → el cliente **marca el punto en un mapa** (lat/lng); el **radio lo configura administración** (`geofenceRadiusKm`). ✔

### Nota de implementación a confirmar
- El **selector de punto** necesita un mapa interactivo. Lo natural es **reusar Google Maps** (`@vis.gl/react-google-maps`), que el app **ya usa** en `/map` para votantes. Esto **sí consume la Maps API** en esa pantalla (como ya ocurre en `/map`). Si prefieres evitar la Maps API también aquí, la alternativa es un mapa estático (react-simple-maps) con menor precisión para marcar el punto. **Pendiente tu visto bueno.**

---

*Fin del blueprint — modo archivo único. Al aprobarlo, se construye por el Orden de build (§8), un commit por paso.*
