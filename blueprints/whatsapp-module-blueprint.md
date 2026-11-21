# Change Blueprint — Módulo WhatsApp (IA + Automatizado), multi-tenant · v3 (builder propio)

> The Architect (brownfield, single-file). **Diseño únicamente — no se aplica nada.**
> Entorno: PRODUCCIÓN, Docker tras Traefik, app Firebase multi-tenant, Genkit+Gemini en el stack.
>
> **Evolución del diseño:** v1 Typebot (descartado, licencia FSL) → v2 Flowise (descartado: exponer
> un builder de terceros aislado por tenant es incómodo, y Flowise reporta mantenimiento detenido) →
> **v3 DEFINITIVO: builder propio con React Flow + intérprete propio dentro de la app.** Cada tenant
> arma su flujo; multi-tenant nativo; IA en Genkit+pgvector; cero motor de terceros.

Last verified: 2026-11-20

---

## §1 Project Overview

### Current state
- App Next.js 14 multi-tenant (Firestore `(default)` + `tenant-{id}`), auth por custom claims, Server
  Actions como control de acceso real, módulos por plan (`APP_MODULES`).
- `messaging_sms` con cupo por plan y cifrado (`crypto.ts`). **Genkit+Gemini** desplegados.
- Toda la data en Firestore. **No hay Postgres. No hay nada de WhatsApp.**

### Target state
Dos submódulos (*Comunicación*), habilitables/cobrables por plan:
- **`whatsapp_automation`** — el tenant arma flujos conversacionales (menús, condiciones, horarios).
- **`whatsapp_ai`** — habilita además el nodo de IA (asistente RAG sobre la KB del tenant).

**Cada tenant construye su propio flujo** con un **editor React Flow dentro de la app** (drag-and-drop
real). El flujo se guarda como JSON y lo ejecuta un **intérprete propio** (máquina de estados). La IA
la resuelve **Genkit + Gemini + pgvector** (ya teníamos la mitad). Conexión **Baileys → Cloud API**.

### Topología (definitiva)
```
Número WA del tenant
   │
Evolution API (v2.3.7, 1 instancia por tenant; Baileys→Cloud API) — solo GATEWAY
   │  webhook de mensaje entrante  ▲  API de envío de respuesta
   ▼                               │
Estratega app (Next.js) — /api/whatsapp/webhook
   ├─ INTÉRPRETE propio: carga flujo del tenant + estado de sesión → ejecuta nodo → responde
   │     ├─ nodos automatización (enviar, preguntar, condición, menú, variable)  → whatsapp_automation
   │     └─ nodo IA → Genkit RAG (Gemini + retriever pgvector, KB del tenant)     → whatsapp_ai
   ├─ EDITOR React Flow (drag-and-drop) — cada tenant arma su flujo
   └─ Server Actions (auth por claims) → Postgres
   ▼
Postgres + pgvector (Docker) — ÚNICO datastore del módulo (NO Firestore):
   flujos · sesiones/estado · config WA · KB+embeddings (pgvector) · logs/uso
```
Infra NUEVA = **solo Evolution (+Redis) + Postgres(pgvector)**. Sin Flowise/Langflow/Typebot.
Multi-tenant = **nativo** (reusa auth/claims de la app) + `tenant_id` en toda query.

## §2 Non-Goals
- No se tocan `messaging_sms`, `notifications`, `activities_calls`.
- **Sin motor de flujos de terceros.** El editor y el intérprete son propios.
- **Chatwoot (handoff humano) y Cloud API oficial → FASE 2** (MVP con Baileys).
- **Data del módulo NO va a Firestore** (costo por lectura del RAG). Firestore sigue para el resto.

## §3 Directory Structure — Delta
```
EstrategaWeb/
├── src/lib/types.ts                           # +2 módulos, permisos, cupo plan, tipos de flujo/nodo
├── src/lib/pg.ts                              # NUEVO — pool Postgres (cliente `pg`), server-only
├── src/lib/evolution.ts                       # NUEVO — cliente Evolution (instancias + envío)
├── src/lib/wa-interpreter.ts                  # NUEVO — máquina de estados que ejecuta un flujo
├── src/lib/wa-flow-schema.ts                  # NUEVO — tipos de nodo + validador de grafo (zod)
├── src/lib/whatsapp-kb.ts                     # NUEVO — ingesta + embeddings (Gemini) → pgvector
├── src/ai/flows/whatsapp-rag.ts               # NUEVO — flujo Genkit: retriever pgvector + Gemini
├── src/components/whatsapp/flow-editor.tsx    # NUEVO — editor React Flow (drag-and-drop)
├── src/app/messaging/whatsapp/                # NUEVO — UI cliente (editor, KB, conexión, pruebas)
├── src/app/admin/whatsapp/                    # NUEVO — panel plataforma (instancias, salud, uso)
├── src/app/api/whatsapp/webhook/route.ts      # NUEVO — recibe eventos Evolution (firmado)
├── deploy/postgres/docker-compose.yml         # NUEVO — servicio de DATOS Postgres(pgvector), STACK PROPIO
├── deploy/postgres/sql/001-init.sql           # NUEVO — schema + pgvector + tablas + índices
└── deploy/whatsapp-stack/docker-compose.yml   # NUEVO — Evolution + Redis (se conecta al Postgres compartido)
```

## §4 Data Model — Delta (Postgres, schema `whatsapp`; todo con `tenant_id`)
- `wa_flow(id, tenant_id, name, graph jsonb, status 'draft'|'published', updated_at)` — el grafo que
  arma el tenant en React Flow. Validado antes de `published`.
- `wa_session(id, tenant_id, remote_jid, flow_id, current_node, vars jsonb, updated_at)` — estado por
  conversación (dónde va + variables recogidas).
- `wa_tenant_config(tenant_id PK, evolution_instance, number, mode 'baileys'|'cloud', connected,
  updated_at)` — secretos cifrados (`crypto.ts`) o Secret Manager.
- `wa_kb(id, tenant_id, title, content, embedding vector(768), source, created_at)` — índice
  `hnsw`/`ivfflat`; **retrieval siempre filtrado por `tenant_id`**.
- `wa_messages(id, tenant_id, direction, type 'ai'|'auto', message_id, payload jsonb, created_at)` —
  log + idempotencia por `message_id`.
- `wa_usage(tenant_id, month, wa_reserved, wa_sent)` — cupo mensual (patrón SMS).

Control Plane (Firestore): solo `integrations/evolution` (baseUrl, pin) no sensible; API keys cifradas.
Plan (Firestore): `maxWhatsappPerMonth?` denormalizado al tenant (igual que `maxSmsPerMonth`).

## §5 Diseño del intérprete y de los nodos (el corazón del módulo)
### Paleta de nodos (MVP)
| Nodo | Hace | Submódulo |
|---|---|---|
| `start` | Entrada + trigger (keyword / primer contacto / cualquiera) | ambos |
| `send_text` | Envía texto (plantilla con `{{variables}}`) | ambos |
| `ask` | Envía pregunta, **espera respuesta**, guarda en variable | ambos |
| `menu` | Envía opciones 1..n, espera selección → ramifica (azúcar de ask+condition) | ambos |
| `condition` | Ramifica según variable (equals/contains/regex) | ambos |
| `set_var` | Asigna variable | ambos |
| `ai` | Llama Genkit RAG (KB del tenant) y responde/continúa | **solo whatsapp_ai** |
| `http` | Llamada saliente (acotada, anti-SSRF) | opcional |
| `end` | Termina la sesión | ambos |

### Ejecución (`wa-interpreter.ts`)
1. Webhook entrante → resolver tenant por `instance` → buscar/crear `wa_session` por `remote_jid`.
2. Si la sesión esperaba input (nodo `ask`/`menu`): guardar la respuesta en la variable y **avanzar**.
3. Ejecutar nodos en cadena hasta toparse con uno que **espera** (`ask`/`menu`) o `end`:
   - `send_text`/`ai` → envían por Evolution; `condition` → ramifica; `set_var` → asigna.
4. Persistir `current_node` + `vars`. **Idempotente por `message_id`.**
### Validador (`wa-flow-schema.ts`)
Antes de `published`: un solo `start`, sin nodos colgados, toda rama llega a `end`, nodo `ai` solo si
`whatsapp_ai` está habilitado. Evita que un flujo mal armado cuelgue la conversación.

## §6 Secretos / env nuevos
App: `DATABASE_URL`, `EVOLUTION_BASE_URL`, `EVOLUTION_API_KEY` (cifrada), `EVOLUTION_WEBHOOK_SECRET`.
Stack: credenciales Postgres, secreto de Evolution. `openssl rand -base64 32`; documentar en `.env.example`.

## §9 Build order (fases; cada paso con Done-when + verify + checkpoint)

**Fase A — Infra (sin tocar la app)**
1. **Dos stacks separados + red externa `estratega_data`:** `deploy/postgres` (servicio de DATOS
   `pgvector/pgvector`, su propio volumen y `001-init.sql`) y `deploy/whatsapp-stack` (**Evolution
   v2.3.7** + Redis, se conecta al Postgres por la red compartida). Postgres como docker ADICIONAL
   para que el dato persista independiente de recrear app/Evolution. Tras Traefik. **Verify:** `up -d`
   del stack postgres primero; `SELECT extname FROM pg_extension WHERE extname='vector'` devuelve
   fila; luego Evolution `GET /` OK. **Checkpoint:** stacks aislados; `down` revierte sin perder datos.
2. Conectar número de prueba (Baileys) y configurar el webhook de Evolution hacia un endpoint eco.
   **Verify:** el webhook llega firmado y se valida.

**Fase B — Datastore + modelo en la app**
3. `src/lib/pg.ts` (pool `pg`, server-only). **Verify:** Server Action hace `SELECT 1`.
4. `types.ts`: +`whatsapp_automation`, +`whatsapp_ai`, permisos, `maxWhatsappPerMonth`; planes + cupo +
   denormalización (patrón SMS). **Verify:** `tsc --noEmit` limpio; editar plan refleja cupo.

**Fase C — Editor de flujos (React Flow) + validador**
5. `wa-flow-schema.ts` (nodos + zod) y `flow-editor.tsx` (React Flow: paleta, arrastrar, conectar,
   panel de config por nodo). Guardar flujo → validar → `wa_flow`. **Verify:** un tenant crea, guarda
   y recarga un flujo; validación rechaza un flujo con nodo colgado.

**Fase D — Intérprete + Evolution (automatización end-to-end) — ✅ CONSTRUIDO (D-wiring)**
6. Construido y cableado: `pg.ts` (pool Postgres), `evolution.ts` (envío/instancias), `ssrf.ts`
   (guarda anti-SSRF con resolución DNS), `wa-store.ts` (flujos/sesiones/cupo, todo por `tenant_id`),
   `webhook/route.ts` (auth por `x-webhook-secret` en tiempo constante → dedupe por `message_id` →
   intérprete con efectos inyectados → envío con cupo → persistencia de sesión),
   `messaging/whatsapp/actions.ts` (guardar/publicar flujo, validado en servidor) y la página conectada
   (cargar/guardar/publicar). `.env` de producción y app unida a la red `estratega_data`.
   **Verify (pendiente con stack en staging):** flujo de prueba (saludo → menú → respuesta) por
   WhatsApp real; `wa_session` avanza; idempotencia por `message_id`; `wa_usage` incrementa; cupo del
   plan se respeta.

**Fase E — IA/RAG (nodo `ai`) — ✅ CONSTRUIDO**
7. Construido: `kb-chunk.ts` (troceado puro + tests), `kb-actions.ts` (subir/listar/borrar KB, gated a
   `whatsapp_ai`, por `ctx.tenantId`), `kb-manager.tsx` (UI: diálogo de carga + lista + borrado, visible
   solo si `aiEnabled`). La ingesta trocea → embebe (Gemini) → `wa_kb` (pgvector) con `tenant_id` y un
   `source`=id de carga para agrupar/borrar. `whatsapp-rag.ts` (ya en D-wiring) recupera por tenant.
   **Verify (con stack en staging):** pregunta por WhatsApp → responde desde la KB del tenant;
   aislamiento (tenant A no recupera KB de B); el gestor de KB se oculta si `whatsapp_ai` no está.

**Fase F — Provisión por tenant, admin y cierre — ✅ CONSTRUIDO**
8. Construido: `connect-actions.ts` (provisión idempotente: crea instancia Evolution derivada del
   tenant + registra webhook + QR de emparejamiento + `wa_tenant_config`), panel de conexión del tenant
   (`connection-panel.tsx`: estado, uso del mes, QR con polling), y `admin/whatsapp` (vista cross-tenant
   de instancias/conexión/consumo, `requirePlatformPermission('whatsapp:read')`) + entrada en el menú.
   **Verify (con stack en staging):** segundo tenant con su número/flujo sin cruce; panel lista
   instancias y consumo.
9. Tests (Jest): intérprete (avance/ramas/espera), validador de flujo, aislamiento KB/tenant, auth
   webhook, conteo de cupo, queries parametrizadas. **Verify:** `npm test` verde.

## §9.1 Migración Baileys → Cloud API (FASE 2)
Cambiar `mode` de la instancia; intérprete, editor y app sin cambios. Cutover por tenant con flag.

## §12 Release y rollback
Rollback app = revertir delta `src/` (módulos off por plan no se muestran). Rollback infra =
`docker compose down` del stack (aislado). Postgres del módulo independiente del Firestore de la app.

## §20.3 Decision log
- **Builder propio (React Flow) + intérprete propio** sobre reusar Flowise/Langflow — multi-tenant
  **nativo** (reusa auth/claims; no hay que aislar un builder de terceros por tenant), drag-and-drop
  real por tenant, licencia MIT, infra más ligera (sin contenedor de motor). *Costo:* construir editor
  + intérprete. *Would reverse if:* se necesitaran flujos de IA muy complejos que justifiquen un motor
  dedicado y se acepte su aislamiento multi-tenant.
- **IA en Genkit + pgvector** — reusa el stack; pgvector = costo fijo (vs. Firestore por lectura).
- **Evolution pin v2.3.7** — v2.4+ activa licencia; v3 (Go) tiene menos features. Solo gateway.
- **Baileys primero** — gratis; riesgo de baneo asumido para MVP (R2).

## §20.4 Riesgos y foco de Cyber Neo (al construir)
- **R1 — Licencia: RESUELTO** (todo MIT/Apache propio; sin terceros con restricción).
- **R2 — Baneo Baileys:** no oficial; mitigar con números dedicados, volumen prudente, ruta a Cloud API.
- **R3 — Aislamiento multi-tenant (CRÍTICO):** toda query con `tenant_id`; retrieval pgvector por
  tenant; webhook resuelve tenant por `instance`. **Foco Cyber Neo:** inyección SQL (queries
  parametrizadas), IDOR/tenant-bleed, SSRF en el nodo `http`, auth del webhook, secretos cifrados.
- **R4 — Flujos que cuelgan / ReDoS:** el validador de grafo es obligatorio antes de publicar; el
  intérprete debe tener timeouts/estado de "sin salida" controlado. **El nodo `condition` con op
  `regex` usa un patrón suministrado por el tenant → el intérprete DEBE protegerse contra ReDoS**
  (regex con límite de tiempo / motor seguro, o restringir a `equals`/`contains` para no-admins).
- **R5 — Costo:** +Evolution+Redis+Postgres. IA por uso, acotada por cupo del plan.
- **R6 — Segundo datastore:** operar Postgres (backups, migraciones) junto a Firebase.

### Validación de seguridad (regla de flujo)
Al construir: graphify → este blueprint (Architect) → **Cyber Neo** sobre el diff (foco R3/R4).
Hallazgos → de vuelta al blueprint para corregir y re-validar.

### §20.5 Registro Cyber Neo — Fase D-wiring (validado)
Alcance: `pg.ts`, `evolution.ts`, `ssrf.ts`, `wa-store.ts`, `whatsapp-rag.ts`, `webhook/route.ts`,
`messaging/whatsapp/actions.ts`, `page.tsx`. Resultado: **sin hallazgos críticos/altos.**
- **SQLi (CWE-89):** todas las queries parametrizadas (`$1..$n`); el literal `::vector` se pasa como
  parámetro con valores numéricos. ✔
- **Auth webhook (CWE-287/208):** `x-webhook-secret` comparado en **tiempo constante**
  (`timingSafeEqual` con guarda de longitud). ✔
- **SSRF nodo `http` (CWE-918):** esquema http(s), blocklist de hosts/IP internas **+ resolución DNS**
  (rechaza dominios públicos que apuntan a IP privada), `redirect: manual`, timeout. ✔
- **IDOR/tenant-bleed (CWE-639):** toda operación por `ctx.tenantId` (nunca del cliente); el webhook
  resuelve el tenant por `instance`; cada query filtra `tenant_id`. ✔
- **Secretos:** credenciales de grado militar en `.env` (git-ignored, verificado); Postgres sin
  exposición a internet; nada hardcodeado en el código. ✔
- **Hardening pendiente (info, no bloqueante):** rate-limit del webhook (mitigado por cupo mensual y
  IA solo en nodo `ai`); política de retención de `wa_messages` (PII).

## Secciones no aplicables
§7 (auth reusa la existente), §8, §10, §11, §13-§18 → NOT APPLICABLE o cubiertas arriba.
