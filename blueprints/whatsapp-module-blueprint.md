# Change Blueprint — Módulo WhatsApp (IA + Automatizado), multi-tenant

> Generado con The Architect (brownfield, single-file). **Diseño únicamente — no se aplica nada.**
> Entorno: PRODUCCIÓN, Docker tras Traefik, Firebase multi-tenant, Genkit+Gemini ya en el stack.

Last verified: 2026-11-20

---

## §1 Project Overview

### Current state
- App Next.js 14 multi-tenant (Firestore `(default)` + `tenant-{id}`), auth por custom claims,
  Server Actions como control de acceso, módulos habilitados por plan (`APP_MODULES`).
- Ya existe `messaging_sms` (grupo *Comunicación*) con cupo por plan y cifrado de secretos.
- **Genkit + Gemini** ya desplegados (`src/ai/flows/*`) — base de IA disponible.
- **No existe nada de WhatsApp** (0 referencias en `src/`).

### Target state
Dos submódulos nuevos en el grupo *Comunicación*, habilitables/cobrables por plan de forma
independiente, **compartiendo un mismo motor de flujo**:
- **`whatsapp_automation`** — flujos conversacionales drag-and-drop (menús, condiciones, variables).
- **`whatsapp_ai`** — los mismos flujos, pero con bloques que llaman al **cerebro RAG en Genkit**
  (base de conocimiento por tenant).

Stack: **Evolution API** (gateway WhatsApp, self-host) + **Typebot** (builder drag-and-drop,
self-host) + **Genkit/Gemini** (IA/RAG, reutilizado) + **Firestore vector search** (RAG store por
tenant). Conexión **Baileys primero → Cloud API después** sin rehacer flujos.

### Topología multi-tenant (la pieza central)
```
Número WA del tenant
   │
Evolution API (1 despliegue, N instancias — 1 por tenant)
   │  integración NATIVA Typebot, por instancia (bot + trigger + URL)
   ▼
Typebot (self-host, 1 workspace por tenant)
   ├─ bloques de automatización           → whatsapp_automation
   └─ bloque "HTTP request" → app /api/whatsapp/ai (Genkit RAG) → whatsapp_ai
         └─ KB + embeddings por tenant (Firestore vector, findNearest)
Estratega app: habilita módulos por plan · config por tenant (instancia Evolution +
   enlace a workspace Typebot) · ingesta de KB · cupo de mensajes · panel admin
```
Mapeo: **1 tenant = 1 instancia Evolution = 1 workspace Typebot = 1 KB en su Firestore**.

## §2 Non-Goals (congelado / fuera de alcance)
- **No se tocan** `messaging_sms`, `notifications` (alertas admin→tenant) ni `activities_calls`
  (call center) — decisión explícita del usuario.
- **Chatwoot (bandeja humana / handoff a agente) queda para FASE 2** — es pesado (Postgres+Redis+
  Sidekiq) y sube costo. El MVP es bot IA + automatización, sin inbox humano.
- **Cloud API oficial queda para FASE 2** — MVP con Baileys (ver §9.1 el plan de migración).
- No se construye editor de flujos propio (se usa Typebot, por decisión del usuario; el trade-off
  queda en §20.3).

## §3 Directory Structure — Delta
```
EstrategaWeb/
├── src/lib/types.ts                         # +2 módulos, +permisos, +cupo plan, +tipos WA
├── src/app/messaging/whatsapp/              # NUEVO — UI cliente (config, KB, enlace a su flujo)
├── src/app/admin/whatsapp/                  # NUEVO — panel plataforma (instancias, salud, uso)
├── src/app/api/whatsapp/webhook/route.ts    # NUEVO — recibe eventos Evolution (firmado)
├── src/app/api/whatsapp/ai/route.ts         # NUEVO — endpoint RAG que Typebot invoca (autenticado)
├── src/ai/flows/whatsapp-rag.ts             # NUEVO — flujo Genkit RAG (retriever Firestore)
├── src/lib/evolution.ts                     # NUEVO — cliente server de Evolution API (cifrado)
├── src/lib/whatsapp-kb.ts                   # NUEVO — ingesta/embeddings de KB por tenant
└── deploy/whatsapp-stack/docker-compose.yml # NUEVO — stack Evolution+Typebot (SEPARADO del app)
```
> El stack de WhatsApp va en **su propio compose** detrás del mismo Traefik, aislado de la app.

## §4 Data Model — Delta
En la **Firestore del tenant** (`tenant-{id}`):
- `integrations/whatsapp` → `{ evolutionInstance, connected, number, typebotWorkspaceId,
  typebotFlowId, mode: 'baileys'|'cloud', updatedAt }`. API key de Evolution **cifrada** (reusar
  `src/lib/crypto.ts`).
- `whatsappKb/{docId}` → `{ title, content, embedding: vector<768>, source, createdAt }` (RAG por
  tenant, aislado).
- `whatsappMessages/{id}` → log de conversaciones (auditoría + métricas), con `type: 'ai'|'auto'`.
- `messaging/usage-YYYY-MM` → extender con `waReserved`/`waSent` (mismo patrón que SMS).

En **`(default)`** (control plane): `integrations/evolution` → `{ baseUrlCipher, globalKeyCipher,
pinnedVersion: '2.3.7' }`; `integrations/typebot` → `{ builderUrl, viewerUrl }`.

### Plan (control plane): `maxWhatsappPerMonth?: number` (denormalizado al tenant, como `maxSmsPerMonth`).

## §5 API Design
### Nuevas superficies
- `POST /api/whatsapp/webhook` — Evolution → app. **Autenticado** por secreto compartido
  (`EVOLUTION_WEBHOOK_SECRET`) y validación de `instance` → tenant. Idempotente por `messageId`.
- `POST /api/whatsapp/ai` — Typebot → app. **Autenticado** (`WHATSAPP_AI_SECRET` o token por tenant).
  Body `{ tenantId, sessionId, message }` → corre `whatsapp-rag.ts` con la KB del tenant → responde
  `{ reply }`. **Aísla por tenant: jamás consulta la KB de otro.**
### Interfaces held constant
- La integración Evolution→Typebot usa el contrato NATIVO de Evolution (no se inventa). La app
  **no** se interpone entre Evolution y Typebot en el flujo normal; solo provisiona la instancia y
  expone el endpoint de IA que Typebot llama.

## §6 Secretos / env nuevos
`EVOLUTION_BASE_URL`, `EVOLUTION_API_KEY` (global, cifrada en reposo), `EVOLUTION_WEBHOOK_SECRET`,
`WHATSAPP_AI_SECRET`. Generar con `openssl rand -base64 32`. Documentar en `.env.example`. Para el
stack `deploy/whatsapp-stack`: sus propias vars de Postgres/Typebot (encryption secret de Typebot,
etc.).

## §9 Build order (fases; cada paso con Done-when + verify + checkpoint)

**Fase A — Infra del stack WhatsApp (sin tocar la app)**
1. `deploy/whatsapp-stack/docker-compose.yml`: Evolution API **pin v2.3.7** (evita activación de
   licencia v2.4+), su Postgres+Redis, Typebot (builder+viewer+db). Tras Traefik, subdominios
   propios. **Done when:** `docker compose config` OK; **Verify:** `docker compose up -d` en staging,
   Evolution responde `GET /` y Typebot builder carga. **Checkpoint:** stack independiente; `down` lo
   revierte sin tocar la app.
2. Conectar **un** número de prueba por QR (Baileys) y crear un flujo mínimo en Typebot que responda
   "hola". **Verify:** mensaje de ida y vuelta real en WhatsApp.

**Fase B — Modelo y habilitación en la app**
3. `types.ts`: +`whatsapp_automation`, +`whatsapp_ai` en `APP_MODULES`; grupos de permiso; `maxWhatsappPerMonth`
   en `Plan`/`Tenant`; tipos WA. **Verify:** `npx tsc --noEmit` limpio.
4. Planes: `maxWhatsappPerMonth` en `upsertPlan`/`seedDefaultPlans` + denormalización al tenant
   (copiar patrón exacto de `maxSmsPerMonth`). **Verify:** editar un plan refleja el límite en el tenant.

**Fase C — Cerebro RAG (Genkit, reutilizado)**
5. `src/ai/flows/whatsapp-rag.ts`: retriever sobre `whatsappKb` del tenant con **Firestore vector
   search** (`findNearest`) + Gemini. **Verify:** test que, dada una KB sembrada, responde citando.
6. `whatsapp-kb.ts` + UI `messaging/whatsapp`: el tenant sube documentos → se generan embeddings
   (Genkit) → se guardan en su Firestore. **Verify:** subir doc → aparece indexado; aislamiento
   (tenant A no ve KB de B).
7. `POST /api/whatsapp/ai` autenticado → llama el flujo. **Verify:** `curl` con token válido responde;
   token inválido → 401; `tenantId` ajeno → 403.

**Fase D — Provisión por tenant**
8. `evolution.ts` (cliente cifrado) + acción de provisión: crear instancia Evolution del tenant,
   configurar su bot Typebot nativo (URL del flujo + trigger) apuntando, para nodos IA, al endpoint
   del paso 7. **Verify:** un segundo número de tenant distinto usa su propio flujo y su propia KB.
9. `webhook/route.ts`: registrar métricas/uso (`waSent`) y log de conversación. **Verify:** enviar N
   mensajes → `messaging/usage` del tenant incrementa; cupo del plan se respeta.

**Fase E — Admin y cierre**
10. `admin/whatsapp`: salud de instancias, estado de conexión, uso por tenant (patrón de
    `admin/messaging`). **Verify:** panel lista instancias y consumo.
11. Tests (Jest) de: RAG, aislamiento de KB, auth de endpoints, conteo de cupo. **Verify:** `npm test` verde.

## §9.1 Migración planificada Baileys → Cloud API (FASE 2, no ahora)
No es migración de datos; es **cambiar el modo de conexión de la instancia Evolution**. El motor
(Typebot) y la app **no cambian**. Parity: mismos flujos responden igual. Cutover por tenant
(flag `mode`). Kill-criteria: si el número oficial no entrega, volver la instancia a Baileys.

## §12 Release y rollback
Rollback de la app = revertir el delta de `src/` (los módulos deshabilitados por plan no se muestran).
Rollback de infra = `docker compose down` del stack WhatsApp (aislado). Sin estado compartido con la app.

## §20.3 Decision log
- **Typebot (builder externo) sobre editor propio React Flow** — elección del usuario. Menos código
  propio; a cambio: +contenedores (builder/viewer/db), multi-tenant vía workspaces de Typebot, y la
  gestión de acceso del tenant al builder (ver riesgo R1/R4). *Would reverse if:* la licencia de
  Typebot impide el uso SaaS multi-tenant (R1) o el costo/complejidad operativa supera el ahorro →
  volver al editor propio embebido.
- **Evolution pin v2.3.7** — v2.4.0+ exige activación contra el servidor de la fundación.
  *Would reverse if:* se acepta el flujo de activación o se adopta Cloud API directo.
- **RAG en Genkit + Firestore vector** sobre Flowise/pgvector — reutiliza stack y aísla por tenant sin
  Postgres extra. *Would reverse if:* el volumen de embeddings exige un vector store dedicado.
- **Baileys primero** — gratis, sin aprobación Meta; riesgo de baneo asumido para MVP (R2).

## §20.4 Riesgos (a resolver ANTES de construir) y foco de Cyber Neo
- **R1 — LICENCIA DE TYPEBOT (bloqueante legal):** Typebot es *source-available*; **revender sus
  funciones dentro de un SaaS multi-tenant de pago puede chocar con sus términos comerciales.**
  Verificar la licencia exacta y, si aplica, su licencia comercial, ANTES de construir. Este es el
  mayor riesgo del módulo.
- **R2 — Baneo de número (Baileys):** conexión no oficial viola los ToS de WhatsApp; el número puede
  caer. Mitiga: números dedicados, volumen prudente, y la ruta de migración a Cloud API (§9.1).
- **R3 — Aislamiento multi-tenant:** `/api/whatsapp/ai` y el webhook DEBEN resolver el tenant de forma
  server-side y **nunca** cruzar KB/flows entre tenants. Foco de Cyber Neo: IDOR/tenant-bleed, SSRF en
  el bloque HTTP de Typebot, autenticación de ambos endpoints, y los secretos de Evolution/Typebot en
  reposo (reusar `crypto.ts`).
- **R4 — Acceso del tenant al builder Typebot:** definir si el tenant edita su workspace directamente
  (auth separada/SSO) o si la plataforma construye por él en el MVP. Decisión de UX pendiente.
- **R5 — Costo:** +contenedores (Evolution+Postgres+Redis+Typebot). Fijar límites de recursos; IA/RAG
  es por-uso (controlable con el cupo por plan).

### Validación de seguridad (tu regla de flujo)
Al construir: graphify → este blueprint (Architect) → **Cyber Neo** sobre el diff con foco en R3
(aislamiento, auth, SSRF, secretos). Hallazgos → de vuelta a este blueprint para corregir.

## Secciones no aplicables
§7 (auth reusa la existente), §8, §10, §11, §13-§18 → NOT APPLICABLE o cubiertas arriba.
