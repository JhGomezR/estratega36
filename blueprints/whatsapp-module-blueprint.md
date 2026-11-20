# Change Blueprint — Módulo WhatsApp (IA + Automatizado), multi-tenant · v2 (Flowise)

> Generado con The Architect (brownfield, single-file). **Diseño únicamente — no se aplica nada.**
> Entorno: PRODUCCIÓN, Docker tras Traefik, app Firebase multi-tenant, Genkit+Gemini ya en el stack.
> **v2:** Typebot descartado por licencia FSL → motor **Flowise (Apache-2.0)**. RAG en **Postgres +
> pgvector** (NO Firestore). UX propia (formularios + React Flow de solo lectura).

Last verified: 2026-11-20

---

## §1 Project Overview

### Current state
- App Next.js 14 multi-tenant (Firestore `(default)` + `tenant-{id}`), auth por custom claims,
  Server Actions como control de acceso real, módulos por plan (`APP_MODULES`).
- Ya existe `messaging_sms` con cupo por plan y cifrado de secretos (`crypto.ts`).
- **Genkit + Gemini** desplegados. **Toda la data vive en Firestore** (aún no hay Postgres).
- **No existe nada de WhatsApp.**

### Target state
Dos submódulos nuevos (*Comunicación*), habilitables/cobrables por plan por separado,
**compartiendo motor**:
- **`whatsapp_automation`** — flujos conversacionales (menús, condiciones, horarios).
- **`whatsapp_ai`** — flujos con IA/RAG (asistente que responde desde la base de conocimiento del tenant).

Decisiones firmes del usuario:
- **Motor: Flowise (Apache-2.0)** — licencia limpia para SaaS de pago. El operador construye los
  *chatflows* plantilla en el editor de Flowise (uso interno); **los tenants NUNCA ven el editor**.
- **RAG obligatorio**, almacenado en **Postgres + pgvector**. **Ningún dato del módulo va a Firebase**
  (motivo: Firestore cobra por lectura; un RAG lee constantemente → costo).
- **UX propia en la app:** el tenant personaliza su bot con **formularios** (textos/horarios) y ve su
  flujo como **diagrama React Flow de SOLO LECTURA** (`nodesDraggable=false`, `nodesConnectable=false`,
  zoom/pan, clic en nodo → modal de edición de texto). Percepción premium, cero errores de usuario.
- **Conexión Baileys primero → Cloud API después** (sin rehacer flujos; §9.1).

### Topología (final)
```
Número WA del tenant
   │
Evolution API (v2.3.7 Node, 1 instancia por tenant; Baileys→Cloud API)
   │  integración NATIVA Flowise por instancia: POST /flowise/create/{instance}
   ▼
Flowise (Apache-2.0, self-host) — motor de ejecución de flujos
   ├─ nodos LLM/RAG → Gemini + retriever pgvector (KB del tenant, aislada)
   └─ nodos lógica/HTTP → app Estratega (acciones/datos) cuando haga falta
   ▼
Postgres + pgvector (Docker) — ÚNICO datastore del módulo (NO Firestore):
   · config WhatsApp por tenant · KB + embeddings (pgvector) · definición de flujos (plantilla)
   · personalización por tenant (textos/horarios) · sesiones · logs/uso
Estratega app (Next.js):
   · UI cliente: formularios + React Flow SOLO LECTURA  · habilitación por plan + cupo
   · admin: salud de instancias y uso por tenant
   · se conecta a Postgres (cliente `pg`) para la data del módulo — NO Firestore
```
Mapeo multi-tenant: **1 tenant = 1 instancia Evolution = 1 chatflow Flowise (plantilla + variables) =
KB propia en pgvector (filtrada por `tenant_id`)**.

## §2 Non-Goals (congelado / fuera de alcance)
- **No se tocan** `messaging_sms`, `notifications`, `activities_calls`.
- **El tenant NO accede al editor de Flowise.** Solo formularios + diagrama de solo lectura.
- **Chatwoot (handoff humano) → FASE 2.** **Cloud API oficial → FASE 2** (MVP con Baileys).
- **La data del módulo NO va a Firestore** (decisión de costo). Firestore sigue para el resto de la app.

## §3 Directory Structure — Delta
```
EstrategaWeb/
├── src/lib/types.ts                          # +2 módulos, +permisos, +cupo plan, +tipos WA
├── src/lib/pg.ts                             # NUEVO — pool de Postgres (cliente `pg`), server-only
├── src/lib/evolution.ts                      # NUEVO — cliente Evolution API (instancias, bot Flowise)
├── src/lib/whatsapp-kb.ts                    # NUEVO — ingesta + embeddings (Gemini) → pgvector
├── src/ai/flows/whatsapp-embed.ts            # NUEVO — flujo Genkit de embeddings (Gemini)
├── src/app/messaging/whatsapp/               # NUEVO — UI cliente (forms + React Flow solo lectura + KB)
├── src/app/admin/whatsapp/                   # NUEVO — panel plataforma (instancias, salud, uso)
├── src/app/api/whatsapp/action/route.ts      # NUEVO — endpoint que Flowise llama (autenticado) p/ datos/acciones
├── deploy/whatsapp-stack/docker-compose.yml  # NUEVO — Evolution + Flowise + Postgres(pgvector)
└── deploy/whatsapp-stack/sql/001-init.sql    # NUEVO — schema + extensión pgvector + índices
```
> El stack WhatsApp va en **su propio compose** tras el mismo Traefik, aislado de la app.

## §4 Data Model — Delta (TODO en Postgres, schema `whatsapp`)
- `wa_tenant_config(tenant_id PK, evolution_instance, number, mode, flowise_chatflow_id,
  connected, updated_at)` — API keys **cifradas** (reusar patrón `crypto.ts`) o en Secret Manager.
- `wa_kb(id, tenant_id, title, content, embedding vector(768), source, created_at)` — índice
  `ivfflat`/`hnsw` sobre `embedding`; **todas las queries filtran por `tenant_id`**.
- `wa_customization(tenant_id, key, value)` — textos/horarios editables por el tenant (inyectados a
  Flowise como variables en runtime).
- `wa_flow_template(id, name, graph_json)` — grafo del chatflow para **renderizar React Flow de solo
  lectura** (exportado de Flowise).
- `wa_session(id, tenant_id, remote_jid, state_json, updated_at)` — si se necesita estado del lado app.
- `wa_messages(id, tenant_id, direction, type 'ai'|'auto', payload, created_at)` — log/uso.
- `wa_usage(tenant_id, month, wa_reserved, wa_sent)` — cupo mensual (espejo del patrón SMS).

**En Control Plane (Firestore) solo config NO sensible de integración:** `integrations/evolution`
(baseUrl, versión pin), `integrations/flowise` (baseUrl). Las API keys, cifradas.

**Plan (Firestore):** `maxWhatsappPerMonth?: number`, denormalizado al tenant (igual que `maxSmsPerMonth`).

## §5 API Design
### Nuevas superficies
- `POST /api/whatsapp/action` — **Flowise → app**. Autenticado (`WHATSAPP_ACTION_SECRET` + `tenant_id`
  validado server-side). Para que un nodo del flujo consulte/escriba datos de negocio. **Aísla por
  tenant.**
- Server Actions de la app → Postgres (config, KB, customización, uso). El control de acceso lo siguen
  dando `getCallerContext`/`assertCan` (no hay reglas de Postgres; **la Server Action es la frontera**).
### Interfaces held constant
- **Evolution → Flowise usa la integración NATIVA** (`/flowise/create/{instance}`). La app no se
  interpone en el camino normal del mensaje; solo provisiona la instancia, configura el bot e inyecta
  variables por tenant.

## §6 Secretos / env nuevos
App: `DATABASE_URL` (Postgres del stack), `EVOLUTION_BASE_URL`, `EVOLUTION_API_KEY` (cifrada),
`FLOWISE_BASE_URL`, `FLOWISE_API_KEY` (cifrada), `WHATSAPP_ACTION_SECRET`. Stack: credenciales de
Postgres, `FLOWISE_USERNAME/PASSWORD`, secreto de Evolution. Generar con `openssl rand -base64 32`;
documentar en `.env.example`.

## §9 Build order (fases; cada paso con Done-when + verify + checkpoint)

**Fase A — Infra del stack (sin tocar la app)**
1. `deploy/whatsapp-stack/docker-compose.yml`: **Evolution v2.3.7** (+ su Redis), **Flowise**,
   **Postgres con pgvector** (imagen `pgvector/pgvector`), `001-init.sql` crea schema + extensión +
   tablas + índices. Tras Traefik, subdominios propios. **Done when:** `docker compose config` OK.
   **Verify:** `up -d` en staging; Evolution `GET /` responde, Flowise UI carga, `SELECT * FROM
   pg_extension WHERE extname='vector'` devuelve fila. **Checkpoint:** stack aislado; `down` revierte.
2. En Flowise, construir el **chatflow plantilla** (IA/RAG + ramas de automatización) con nodo
   retriever apuntando a pgvector y nodo LLM a Gemini. Conectar un número de prueba (Baileys) y
   enlazar la instancia a Flowise (`/flowise/create/{instance}`). **Verify:** mensaje real de ida y
   vuelta respondido por el chatflow.

**Fase B — Datastore Postgres en la app**
3. `src/lib/pg.ts`: pool `pg` server-only (el server standalone de Next admite pool a nivel módulo).
   **Verify:** una Server Action de prueba hace `SELECT 1`.
4. `types.ts`: +`whatsapp_automation`, +`whatsapp_ai`, permisos, `maxWhatsappPerMonth`, tipos WA.
   Planes: cupo + denormalización (patrón `maxSmsPerMonth`). **Verify:** `npx tsc --noEmit` limpio;
   editar plan refleja el cupo en el tenant.

**Fase C — RAG (Gemini embeddings → pgvector)**
5. `whatsapp-embed.ts` + `whatsapp-kb.ts` + UI de KB: el tenant sube documentos → embeddings con
   Gemini → `wa_kb` (pgvector) con su `tenant_id`. **Verify:** subir doc → fila con `embedding`;
   retrieval por similitud filtrado por tenant; tenant A NO recupera KB de B.
6. Validar end-to-end: pregunta por WhatsApp → Flowise recupera de pgvector (KB del tenant) → responde
   citando. **Verify:** respuesta correcta y aislada por tenant.

**Fase D — Provisión y personalización por tenant**
7. `evolution.ts` + acción de provisión: crear instancia Evolution del tenant y su bot Flowise nativo;
   guardar `wa_tenant_config`. **Verify:** segundo tenant usa su propia instancia/KB sin cruce.
8. Formularios de personalización (textos/horarios) → `wa_customization`; inyección como variables al
   iniciar sesión en Flowise. **Verify:** cambiar un texto en el form se refleja en la respuesta del bot.
9. Diagrama **React Flow de solo lectura** desde `wa_flow_template.graph_json`. **Verify:** se ve el
   flujo, zoom/pan, nodos no arrastrables ni conectables; clic en nodo → modal.

**Fase E — Cupo, admin y cierre**
10. Conteo de uso (`wa_usage`) y enforcement del cupo del plan. `admin/whatsapp`: salud de instancias +
    uso por tenant. **Verify:** enviar N mensajes incrementa uso; superar cupo bloquea; panel lista todo.
11. Tests (Jest): aislamiento de KB/tenant, auth de `/api/whatsapp/action`, conteo de cupo, queries
    parametrizadas. **Verify:** `npm test` verde.

## §9.1 Migración planificada Baileys → Cloud API (FASE 2)
Cambiar `mode` de la instancia Evolution; motor (Flowise) y app sin cambios. Cutover por tenant con
flag; kill-criteria: si el número oficial no entrega, volver a Baileys.

## §12 Release y rollback
Rollback app = revertir delta `src/` (módulos deshabilitados por plan no se muestran). Rollback infra =
`docker compose down` del stack (aislado). El Postgres del módulo es independiente del Firestore de la
app → sin estado compartido.

## §20.3 Decision log
- **Flowise (Apache-2.0)** sobre Typebot (FSL) — licencia permisiva sin restricción de reventa SaaS.
  *Would reverse if:* se compra licencia comercial de Typebot y se prefiere su motor.
- **React Flow SOLO como visualización** (no editor ni motor) — el motor es Flowise; React Flow pinta
  un grafo estático. Horas de trabajo, no meses. *Would reverse if:* se quisiera edición visual libre
  (entonces evaluar motor propio).
- **Data del módulo en Postgres + pgvector, NO Firestore** — Firestore cobra por lectura y el RAG lee
  mucho; pgvector = costo fijo. *Trade-off:* la app gana un SEGUNDO datastore (backups, migraciones,
  pooling) distinto al patrón Firestore. *Would reverse if:* el volumen fuese mínimo y el costo de
  operar Postgres superara el ahorro.
- **Evolution pin v2.3.7 (Node)** — v2.4+ activa licencia; v3 (Go) tiene menos integraciones nativas.
- **Baileys primero** — gratis, riesgo de baneo asumido para MVP (R2).

## §20.4 Riesgos y foco de Cyber Neo (al construir)
- **R1 — Licencia: RESUELTO.** Flowise Apache-2.0; Typebot descartado.
- **R2 — Baneo Baileys:** conexión no oficial viola ToS de WhatsApp; mitigar con números dedicados,
  volumen prudente y ruta a Cloud API (§9.1).
- **R3 — Aislamiento multi-tenant (CRÍTICO, ahora en SQL):** toda query filtra por `tenant_id`;
  retrieval pgvector por tenant; `/api/whatsapp/action` resuelve el tenant server-side. **Foco Cyber
  Neo:** inyección SQL (queries parametrizadas), IDOR/tenant-bleed, SSRF en nodos HTTP de Flowise,
  secretos (Evolution/Flowise key, `DATABASE_URL`) cifrados en reposo.
- **R4 — Contrato de plantilla + variables:** definir qué textos/horarios son editables y cómo se
  inyectan a Flowise; el operador mantiene el/los chatflow(s) plantilla.
- **R5 — Costo:** +contenedores (Evolution+Redis+Flowise+Postgres). Fijar límites de recursos; IA por
  uso, acotada por el cupo del plan.
- **R6 — Segundo datastore:** el equipo debe operar Postgres (backups, migraciones) junto a Firebase.

### Validación de seguridad (regla de flujo)
Al construir: graphify → este blueprint (Architect) → **Cyber Neo** sobre el diff (foco R3). Hallazgos
→ de vuelta al blueprint para corregir y re-validar.

## Secciones no aplicables
§7 (auth reusa la existente), §8, §10, §11, §13-§18 → NOT APPLICABLE o cubiertas arriba.
