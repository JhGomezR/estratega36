import type { LegalCountryCode, LegalDocKind } from '@/lib/legal/documents';

export type WithId<T> = T & { id: string };

/** Representante legal del cliente, capturado al crear el tenant. */
export type TenantRepresentative = {
    fullName: string;
    idType: string;
    idNumber: string;
    phone: string;
    email: string;
};

/** Versiones por tipo de documento (número incremental; 0 = no vigente). */
export type LegalVersionMap = Partial<Record<LegalDocKind, number>>;

/**
 * Catálogo editable en el Control Plane (`legalDocuments/{country}-{kind}`).
 * Fuente de autoría: contiene el borrador en edición y la versión vigente.
 */
export type LegalDocumentCatalog = WithId<{
    country: LegalCountryCode;
    kind: LegalDocKind;
    title: string;
    /** Versión publicada vigente (0 = aún no publicada). */
    currentVersion: number;
    /** Borrador en edición (HTML con variables {{...}}). */
    draftHtml?: string;
    draftTitle?: string;
    draftUpdatedAt?: string;
    updatedByName?: string;
}>;

/**
 * Versión inmutable publicada de un documento del catálogo
 * (`legalDocuments/{country}-{kind}/versions/{n}`).
 */
export type LegalDocumentVersion = WithId<{
    version: number;
    title: string;
    html: string;
    contentHash: string;
    publishedAt: string;
    publishedByUid: string;
    publishedByName: string;
    notes?: string;
}>;

/**
 * Documento legal vigente REPLICADO a la base del tenant
 * (`legalDocuments/{kind}`), para que el cliente lo lea desde su propia base.
 */
export type TenantLegalDocument = WithId<{
    country: LegalCountryCode;
    kind: LegalDocKind;
    version: number;
    title: string;
    html: string;
    contentHash: string;
    publishedAt: string;
}>;

/**
 * Registro inmutable de aceptación de un documento por el admin del tenant.
 * Vive en la base del tenant: `legalAcceptances/{kind}-v{version}`.
 */
export type LegalAcceptance = WithId<{
    documentId: string;
    kind: LegalDocKind;
    country: LegalCountryCode;
    version: number;
    /** Hash del contenido (plantilla) aceptado (valor probatorio). */
    contentHash?: string;
    acceptedByUid: string;
    acceptedByName: string;
    /** Correo del firmante (identificación del firmante). */
    acceptedByEmail?: string;
    /** Documento de identidad del firmante (identificación del firmante). */
    acceptedByDocument?: string;
    /** IP pública desde donde se aceptó (capturada en el servidor). */
    ipAddress?: string;
    /** User-Agent del navegador/dispositivo desde donde se aceptó. */
    userAgent?: string;
    /** Copia exacta del HTML renderizado (variables sustituidas) que vio el firmante. */
    renderedHtmlSnapshot?: string;
    /** SHA-256 del `renderedHtmlSnapshot` (integridad del texto aceptado). */
    renderedHash?: string;
    acceptedAt: string;
}>;

/**
 * Configuración legal denormalizada en la base del tenant (`settings/legal`),
 * legible por sus miembros. Permite al gate del cliente saber qué documentos
 * aplican y si ya fueron aceptados, sin leer el Control Plane.
 */
export type TenantLegalSettings = {
    country: LegalCountryCode;
    companyName: string;
    representativeName: string;
    /** Región de datos (región del proveedor de nube). */
    dataRegion?: string;
    /** Versiones vigentes por tipo de documento. */
    requiredVersions?: LegalVersionMap;
    /** Versiones aceptadas por tipo de documento. */
    acceptedVersions?: LegalVersionMap;
    /** Sello combinado vigente (`c@v{n}|k@v{m}`) para comparar en el gate. */
    requiredVersion: string;
    /** Sello combinado aceptado (si coincide con requiredVersion → al día). */
    acceptedVersion?: string;
    acceptedAt?: string;
    acceptedByUid?: string;
    acceptedByName?: string;
};

/**
 * Documento `settings/support` replicado en la base del tenant. Lo lee la
 * página /soporte del app del tenant para mostrar a quién contactar según el
 * nivel de soporte del cliente (primario = AXCYS, terciario = reseller), sin
 * tener que leer el Control Plane. Se siembra al aprovisionar el tenant.
 */
export type TenantSupportSettings = {
    level: 'primario' | 'terciario';
    /** Nombre visible del canal de soporte (AXCYS o nombre del reseller). */
    name: string;
    /** Razón social (solo soporte primario de AXCYS). */
    legalName?: string;
    email?: string;
    phone?: string;
    /** Sitio web (solo soporte primario de AXCYS). */
    web?: string;
};

export type Voter = WithId<{
  firstName: string;
  lastName: string;
  age: number;
  idType: string;
  /**
   * Documento y teléfono: CIFRADOS a nivel de campo (AES-256-GCM) + índice
   * ciego (HMAC) para dedupe/búsqueda, y una MÁSCARA en claro para mostrar sin
   * descifrar. Los campos `idNumber`/`phone` en claro son LEGACY (pre-migración):
   * tras la migración quedan ausentes y se usan los `*Enc`/`*Hash`/`*Mask`.
   */
  idNumber?: string;        // legacy (plano) — no usar para datos nuevos
  idNumberEnc?: string;     // base64(iv|tag|ciphertext)
  idNumberHash?: string;    // HMAC-SHA256 del documento normalizado (dedupe/búsqueda)
  idNumberMask?: string;    // p. ej. "12***789" (display)
  email?: string;
  phone?: string;           // legacy (plano) — no usar para datos nuevos
  phoneEnc?: string;
  phoneHash?: string;
  phoneMask?: string;
  countryId: string;
  departmentId: string;
  cityId: string;
  vereda: string;
  address: string;
  promoterId: string;
  /** Campaña a la que pertenece el votante. Vacío/ausente = sin campaña. */
  campaignId?: string;
  registrationDate: string;
  latitude?: number;
  longitude?: number;
  sector?: string;
  status: 'activo' | 'inactivo';
  /**
   * Si este votante fue PROMOVIDO a usuario (cuenta de acceso), aquí queda el
   * uid del usuario resultante. Preserva el enlace de referido y evita que el
   * Mapa de Red lo muestre dos veces: aparece como nodo de usuario (con su
   * propia descendencia), no como hoja de votante.
   */
  userId?: string;

  // --- Cumplimiento: consentimiento del titular (manejo especial/político) ---
  /** El titular autorizó el tratamiento de sus datos. */
  consentAccepted?: boolean;
  /** Fecha/hora (ISO) en que se registró la autorización. */
  consentAt?: string;
  /** Canal por el que se capturó la autorización: web, app, promotor, caseo. */
  consentChannel?: string;

  // --- Cumplimiento: reclamo / solicitud de baja en trámite ---
  /**
   * Estado de reclamo del titular. Si es `'reclamo'`, el votante queda en
   * `status: 'inactivo'`, se EXCLUYE de mensajería y segmentación, y su PII se
   * ENMASCARA para todos (bloqueo de uso) mientras se resuelve.
   */
  claimStatus?: 'reclamo' | 'resuelto';
  /** Nota del reclamo (motivo / referencia). */
  claimNote?: string;
  /** Fecha/hora (ISO) de la última actualización del reclamo. */
  claimUpdatedAt?: string;

  /**
   * Opt-out de comunicaciones (respondió "SALIR"/baja). Si es `true`, el
   * votante NO recibe SMS/WhatsApp ni aparece en listas de envío.
   */
  optOut?: boolean;
  /** Fecha/hora (ISO) del opt-out. */
  optOutAt?: string;
}>;

export type Investor = {
  id: string;
  firstName: string;
  lastName: string;
  description: string;
  investmentAmount: number;
}

export type Campaign = WithId<{
  name: string;
  description: string;
  campaignType: string;
  hasInvestors: boolean;
  investors?: Investor[];
  goal: string;
  startDate: string;
  endDate: string;
  status: 'Futura' | 'En Campaña' | 'Finalizada' | 'Archivada';
  progress: number;
}>;

export type Task = WithId<{
  title: string;
  description?: string;
  assignedToId: string;
  startDate: string;
  dueDate: string;
  status: 'pendiente' | 'en_curso' | 'finalizada' | 'archivada';
  priority: 'normal' | 'alta' | 'urgente';
}>;

// ---------------------------------------------------------------------------
// CASEO (casa a casa / rutas de campo). Un "caseo" es una ruta asignada a un
// usuario del equipo: puede ser por PUNTOS (lista de votantes a visitar) o de
// BARRIDO (un área geográfica: centro + radio). Vive en la colección `caseo`
// de la base del tenant. El gating: módulo de plan `caseo` ∩ permisos `caseo:*`.
// ---------------------------------------------------------------------------

/** Estado operativo del caseo (progreso en campo). */
export const CaseoStatus = ['pendiente', 'en_curso', 'completada', 'desviada', 'en_pausa'] as const;
export type CaseoStatusValue = (typeof CaseoStatus)[number];

/** Tipo de caseo: por puntos (votantes) o de barrido (área). */
export type CaseoType = 'puntos' | 'barrido';

/** Vértice geográfico. */
export type LatLngPoint = { lat: number; lng: number };

/**
 * Área de un caseo de barrido: POLÍGONO (lista ordenada de vértices, mín. 3).
 * El agente de campo debe permanecer dentro de este polígono; si su GPS sale,
 * el caseo se marca como 'desviada'.
 */
export type CaseoArea = {
  polygon: LatLngPoint[];
};

export type Caseo = WithId<{
  name: string;
  type: CaseoType;
  /** Usuario del equipo al que se asigna la ruta. */
  assignedToId: string;
  /** ISO de asignación. */
  assignedAt: string;
  /** Estado operativo. */
  status: CaseoStatusValue;
  /** Soft-delete: 'inactivo' = archivado (oculto de la lista). */
  status_caseo: 'activo' | 'inactivo';
  /** Votantes a visitar (solo `type === 'puntos'`). */
  voterIds: string[];
  /** Área a barrer (solo `type === 'barrido'`). */
  area?: CaseoArea;
}>;

/** Migaja GPS del recorrido del agente (para seguimiento/historial futuro). */
export type CaseoHistory = WithId<{
  lat: number;
  lng: number;
  timestamp: string;
}>;

export const CallStatus = ['pendiente', 'atendida'] as const;

export type Call = WithId<{
  voterId: string;
  userId?: string;
  status: (typeof CallStatus)[number];
  status_call?: 'activo' | 'inactivo';
  callDate?: string;
  attempts: number;
  details?: string;
}>;

export type User = WithId<{
  firstName: string;
  lastName: string;
  idType: string;
  idNumber: string;
  email: string;
  phone: string;
  roleId: string;
  cityIds: string[];
  campaignIds: string[];
  avatar: string;
  status: 'activo' | 'inactivo';
  parentId?: string;
}>;

export type Country = WithId<{
    name: string;
    currency: string;
    language: string;
    status: 'activo' | 'inactivo';
}>;

export type Department = WithId<{
    name: string;
    status: 'activo' | 'inactivo';
    parentCountryId: string;
}>;

export type City = WithId<{
  name: string;
  latitude: number;
  longitude: number;
  status: 'activo' | 'inactivo';
  parentDepartmentId: string;
}>;

export type Role = WithId<{
  name: string;
  permissions: string[];
  status: 'activo' | 'inactivo';
  trash?: boolean;
  /**
   * Enmascaramiento de PII en pantalla para este rol. `true` (o ausente) =
   * ENMASCARADO por defecto (el rol ve `300***4567` / `a***@dominio`). El
   * administrador del tenant puede desactivarlo para los roles que considere.
   * Los administradores/operadores nunca se enmascaran.
   */
  maskPhone?: boolean;
  maskEmail?: boolean;
}>;

export const permissionGroups: Record<string, readonly string[]> = {
  campaign: ["read", "create", "update", "delete"],
  voter: ["read", "create", "update", "delete"],
  user: ["read", "create", "update", "delete"],
  role: ["read", "create", "update", "delete"],
  city: ["read", "create", "update", "delete"],
  task: ["read", "create", "update", "delete"],
  call: ["read", "create", "update", "delete"],
  caseo: ["read", "create", "update", "delete"],
  form: ["read", "create", "update", "delete"],
  message: ["read", "create"],
  whatsapp: ["read", "create", "update"],
  report: ["read"],
  setting: ["update"],
  log: ["read"],
};

const generatePermissions = (): readonly string[] => {
  const allPermissions: string[] = [];
  for (const module in permissionGroups) {
    permissionGroups[module].forEach(action => {
      allPermissions.push(`${module}:${action}`);
    });
  }
  return allPermissions as readonly string[];
}

export const availablePermissions = generatePermissions();

export type Permission = (typeof availablePermissions)[number];

export type BrandingSettings = {
  /** Nombre de marca de la plataforma (título del navegador, cabeceras). */
  appName?: string;
  primaryColor?: string;
  accentColor?: string;
  sidebarColor?: string;
  /** Logo de la aplicación (barra lateral / login), data URI o URL. */
  logoUrl?: string;
  /** Favicon (icono de pestaña), data URI o URL. */
  faviconUrl?: string;
  /** Imagen de fondo del login. */
  loginImageUrl?: string;
};

export type ManagedList = WithId<{
    name: string;
    items: string[];
}>;

export type GeneratedStrategy = WithId<{
    campaignId: string;
    generatedAt: string;
    status: 'active' | 'archived';
    inputs: {
        campaignData: string;
        lugar: string;
        objectives: string;
        resourceConstraints?: string;
    };
    outputs: {
        diagnostico: string;
        marca: string;
        audiencia: string;
        operacion: string;
        consistencia: string;
        microtargeting: string;
        recomendaciones: string;
        riesgos: string;
    };
}>;

export type Keyword = WithId<{
    keyword: string;
    source: 'facebook' | 'twitter' | 'instagram';
    status: 'active' | 'paused';
}>;

export type SocialMention = WithId<{
    keywordId: string;
    source: 'facebook' | 'twitter' | 'instagram';
    content: string;
    author: string;
    url: string;
    timestamp: string;
    sentiment: 'positive' | 'negative' | 'neutral' | 'unprocessed';
    latitude?: number;
    longitude?: number;
}>;

export type SocialApiSettings = {
  facebookGraphApiToken?: string;
  facebookAppId?: string;
};

/* ───────────────────────── Mensajería (SMS) ───────────────────────── */

/**
 * Config de la integración Inalambria Express. Vive en el Control Plane
 * (`(default)/integrations/inalambria`). La cuenta es ÚNICA de plataforma; el
 * cupo por tenant lo contamos nosotros (ver `MessagingUsage`).
 */
export type InalambriaConfig = {
  /** API key CIFRADA en reposo (AES-256-GCM). Nunca en claro, nunca al cliente. */
  apiKeyCipher?: string;
  /** Últimos 4 caracteres, solo para mostrar enmascarada en la UI. */
  apiKeyLast4?: string;
  configured?: boolean;
  /** Remitente / sender por defecto (si aplica). */
  sender?: string;
  /** País por defecto en ISO (ej. 'CO'). */
  defaultCountry?: string;
  /** Radio de geocerca en km. Lo fija ADMINISTRACIÓN, no el cliente. */
  geofenceRadiusKm?: number;
  /** Última verificación de conexión (ISO). */
  verifiedAt?: string;
};

/**
 * Configuración GLOBAL de la pasarela de pago WOMPI (cuenta única de la
 * plataforma). Vive en `(default)/integrations/wompi`. Los secretos se guardan
 * CIFRADOS en reposo (AES-256-GCM) y NUNCA viajan al cliente. La llave pública
 * de WOMPI no es secreta (se usa en el checkout), por eso se guarda en claro.
 */
export type WompiConfig = {
  configured?: boolean;
  /** Entorno activo: pruebas (sandbox) o producción. */
  environment?: 'sandbox' | 'production';
  /** Llave pública (pub_test_… / pub_prod_…). NO es secreta. */
  publicKey?: string;
  /** Llave privada CIFRADA (prv_…). Solo servidor. */
  privateKeyCipher?: string;
  privateKeyLast4?: string;
  /** Secreto de eventos CIFRADO (firma de webhooks). Solo servidor. */
  eventsSecretCipher?: string;
  eventsSecretLast4?: string;
  /** Secreto de integridad CIFRADO (firma del checkout). Solo servidor. */
  integritySecretCipher?: string;
  integritySecretLast4?: string;
  /** Última verificación de conexión (ISO). */
  verifiedAt?: string;
};

export type SmsMessageType = 'immediate' | 'scheduled';
export type SmsMessageStatus = 'queued' | 'processing' | 'sent' | 'failed' | 'cancelled';

/** Un envío de SMS (historial por tenant: `tenant-{id}/smsMessages`). */
export type SmsMessage = WithId<{
  /** Texto, o patrón con {{var}} si `personalized`. */
  content: string;
  personalized: boolean;
  type: SmsMessageType;
  scheduledAt?: string;
  flashSms?: boolean;
  /** Descripción legible de la audiencia (trazabilidad). */
  audience: string;
  recipientsCount: number;
  /** Mensajes estimados al enviar (reservados contra el cupo). */
  estimatedMessages: number;
  /** Mensajes reales, conciliados desde Inalambria. */
  actualMessages?: number;
  jobId?: string;
  consumptionId?: string;
  status: SmsMessageStatus;
  errorCode?: string;
  createdByUid: string;
  createdAt: string;
  updatedAt?: string;
}>;

/**
 * Contador de cupo por mes (tenant: `tenant-{id}/messaging/usage-YYYY-MM`).
 * `smsReserved` es lo COMPROMETIDO (reservado al enviar/programar) y es la base
 * del control de cupo; `smsSent` es lo confirmado por la conciliación.
 */
export type MessagingUsage = {
  month: string; // 'YYYY-MM' en la zona de la app
  smsReserved: number;
  smsSent: number;
};

/**
 * Branding for a tenant. Managed exclusively from the Control Plane
 * (no longer editable from inside the tenant app).
 */
export type TenantBranding = {
    primaryColor?: string;
    accentColor?: string;
    sidebarColor?: string;
    logoUrl?: string;
    loginImageUrl?: string;
};

export type TenantStatus = 'provisioning' | 'active' | 'inactive' | 'failed';

/**
 * A tenant lives in the Control Plane (the `(default)` database).
 * Its business data lives in its OWN named Firestore database (`databaseId`).
 */
/**
 * Módulos "de negocio" que un PLAN puede habilitar para un tenant. El gating
 * combina PLAN (qué módulos existen) ∩ RBAC (qué acciones por rol).
 */
export const APP_MODULES = [
  // Cada módulo es INDIVIDUAL (facturable por separado) y tiene su propia
  // regla de acceso vía el gating de plan. `group` es solo para agrupar en la UI.
  { key: 'campaigns',            label: 'Campañas',                 group: 'Operación' },
  { key: 'voters',               label: 'Votantes',                 group: 'Operación' },
  { key: 'voters_map',           label: 'Mapa de Votantes',         group: 'Operación' },
  { key: 'network',              label: 'Mapa de Red',              group: 'Operación' },
  { key: 'caseo',                label: 'Caseo',                    group: 'Operación' },
  { key: 'messaging_sms',        label: 'Mensajería SMS',           group: 'Comunicación' },
  { key: 'whatsapp_automation',  label: 'WhatsApp Automatizado',    group: 'Comunicación' },
  { key: 'whatsapp_ai',          label: 'WhatsApp IA',              group: 'Comunicación' },
  { key: 'activities_calendar',  label: 'Calendario',               group: 'Actividades' },
  { key: 'activities_calls',     label: 'Llamadas',                 group: 'Actividades' },
  { key: 'activities_tasks',     label: 'Tareas',                   group: 'Actividades' },
  { key: 'analysis_campaign',    label: 'Análisis de Campaña (IA)', group: 'Análisis IA' },
  { key: 'analysis_strategies',  label: 'Generador de Estrategias', group: 'Análisis IA' },
  { key: 'analysis_social',      label: 'Escucha Social',           group: 'Análisis IA' },
  { key: 'admin_roles',          label: 'Roles',                    group: 'Administración' },
  { key: 'admin_users',          label: 'Usuarios',                 group: 'Administración' },
  { key: 'admin_cities',         label: 'Ciudades',                 group: 'Administración' },
  { key: 'admin_forms',          label: 'Formularios',              group: 'Administración' },
  { key: 'admin_settings',       label: 'Configuración',            group: 'Administración' },
] as const;

export type AppModuleKey = (typeof APP_MODULES)[number]['key'];

/**
 * Relaciona cada GRUPO de permisos (RBAC, ver `permissionGroups`) con los
 * módulos de PLAN que lo habilitan. Un grupo de permisos solo tiene sentido si
 * el plan del tenant incluye al menos uno de sus módulos; se usa para NO
 * ofrecer permisos de módulos ausentes del plan en el editor de roles (igual
 * que el sidebar oculta esos módulos). `report` cubre las 3 funciones de IA;
 * `user` cubre tanto la gestión de usuarios como el Mapa de Red; `log`
 * (auditoría) se considera parte de la administración/configuración.
 */
export const PERMISSION_GROUP_MODULES: Record<string, AppModuleKey[]> = {
  campaign: ['campaigns'],
  voter: ['voters', 'voters_map'],
  user: ['network', 'admin_users'],
  role: ['admin_roles'],
  city: ['admin_cities'],
  task: ['activities_calendar', 'activities_tasks'],
  call: ['activities_calls'],
  caseo: ['caseo'],
  form: ['admin_forms'],
  message: ['messaging_sms'],
  whatsapp: ['whatsapp_automation', 'whatsapp_ai'],
  report: ['analysis_campaign', 'analysis_strategies', 'analysis_social'],
  setting: ['admin_settings'],
  // Mapeado a [] a propósito: `log` (auditoría) es EXCLUSIVO de la administración
  // de plataforma (Control Plane), nunca se ofrece en los roles de un tenant.
  log: [],
};

/** Un plan comercial: define qué módulos habilita. Vive en `(default)/plans`. */
export type Plan = WithId<{
    name: string;
    description?: string;
    modules: string[];
    /** Máximo de usuarios que puede crear el tenant. 0/ausente = ilimitado. */
    maxUsers?: number;
    /** Máximo de roles que puede crear el tenant. 0/ausente = ilimitado. */
    maxRoles?: number;
    /** Máximo de campañas activas (no archivadas). 0/ausente = ilimitado. */
    maxCampaigns?: number;
    /** Cupo de SMS por mes (contado por nosotros). 0/ausente = ilimitado. */
    maxSmsPerMonth?: number;
    /** Cupo de mensajes de WhatsApp por mes (contado por nosotros). 0/ausente = ilimitado. */
    maxWhatsappPerMonth?: number;
    /** Precio por ciclo de facturación (el tenant hereda el de su ciclo). */
    prices?: { monthly?: number; semiannual?: number; annual?: number };
    /** Moneda de los precios (ej. 'COP', 'USD'). */
    currency?: string;
    status: 'activo' | 'inactivo';
}>;

/** Estado de facturación DENORMALIZADO en el tenant. */
export type TenantBilling = {
    cycle: import('@/lib/billing').BillingCycle;
    /** Monto del ciclo (heredado del plan al crear/cambiar de plan). */
    amount: number;
    currency: string;
    /** Fecha ISO hasta la que el tenant está cubierto. Si ya pasó → vencido. */
    paidThrough: string;
    status: 'al_dia' | 'vencido';
    lastPaymentAt?: string;
};

/** Registro de un pago (trazabilidad). Vive en `(default)/tenants/{id}/payments`. */
export type TenantPayment = WithId<{
    amount: number;
    currency: string;
    cycle: import('@/lib/billing').BillingCycle;
    /** Periodo cubierto por este pago. */
    periodStart: string;
    periodEnd: string;
    paidAt: string;
    recordedByUid: string;
    recordedByEmail?: string;
    notes?: string;
    /** Origen del pago: 'manual' (operador) o 'wompi' (pasarela). Ausente = manual. */
    source?: 'manual' | 'wompi';
    /** Id de la transacción WOMPI (si el pago vino de la pasarela). */
    wompiTransactionId?: string;
    /** Id del link de pago WOMPI que originó la transacción. */
    wompiPaymentLinkId?: string;
    /** Monto pagado en centavos reportado por la pasarela (informativo). */
    paidAmountInCents?: number;
}>;

/** Municipio de un país en el catálogo de ubicaciones (Control Plane). */
export type LocationCity = {
    label: string;
    name: string;
    dept: string;
    lat: number;
    lng: number;
    active: boolean;
};

/** Catálogo de ubicaciones de un país. Vive en `(default)/locations/{id}`. */
export type LocationDoc = WithId<{
    name: string;
    active: boolean;
    cities: LocationCity[];
}>;

export type NotificationAudience = 'all' | 'tenant';

/**
 * Notificación del sistema. FUENTE ÚNICA en el Control Plane
 * (`(default)/notifications`): los tenants la leen directamente (solo lectura),
 * por lo que editarla o borrarla desde el admin se refleja en todos sin copias
 * ni propagación. `audience: 'all'` es difusión a todos los tenants;
 * `audience: 'tenant'` va dirigida al `tenantId` indicado.
 */
export type Notification = WithId<{
    title: string;
    body: string;
    /** Imagen incrustada como data URL base64 (opcional). */
    imageUrl?: string;
    audience: NotificationAudience;
    /** Solo cuando audience === 'tenant'. */
    tenantId?: string;
    /** Origen/tipo. Ausente = notificación manual del operador. */
    kind?: 'billing-reminder' | string;
    createdAt: string;
    updatedAt?: string;
    status: 'activo' | 'inactivo';
}>;

export type Tenant = WithId<{
    displayName: string;
    companyName: string;
    /** Ciudad del tenant (para el mapa de ubicaciones). */
    city?: string;
    /** País del tenant (define los documentos legales aplicables). */
    country?: LegalCountryCode;
    /** Representante legal del cliente (capturado al crear el tenant). */
    representative?: TenantRepresentative;
    /**
     * Estado de aceptación legal, DENORMALIZADO en el Control Plane para que el
     * panel del operador vea qué aceptó cada tenant sin leer su base dedicada.
     */
    legal?: {
        country?: LegalCountryCode;
        requiredVersions?: LegalVersionMap;
        acceptedVersions?: LegalVersionMap;
        requiredVersion?: string;
        acceptedVersion?: string;
        acceptedAt?: string;
        acceptedByName?: string;
    };
    /** Id del plan asignado (referencia a `(default)/plans/{plan}`). */
    plan: string;
    /**
     * Módulos habilitados, DENORMALIZADOS desde el plan al aprovisionar/cambiar
     * de plan. Permite el gating sin lecturas ni reglas extra. Ausente =
     * (backward-compat) todos los módulos habilitados.
     */
    planModules?: string[];
    /**
     * Límites denormalizados desde el plan (como planModules) para poder
     * hacerlos cumplir en el servidor sin leer la colección `plans`.
     * 0/ausente = ilimitado.
     */
    maxUsers?: number;
    maxRoles?: number;
    maxCampaigns?: number;
    /** Cupo de SMS por mes, denormalizado desde el plan. 0/ausente = ilimitado. */
    maxSmsPerMonth?: number;
    /** Cupo de WhatsApp por mes, denormalizado desde el plan. 0/ausente = ilimitado. */
    maxWhatsappPerMonth?: number;
    /** Facturación denormalizada (ciclo, monto, cobertura, estado). */
    billing?: TenantBilling;
    /**
     * Método de cobro del tenant:
     *  - 'efectivo': el operador registra el pago a mano (comportamiento actual).
     *  - 'wompi': cobro por pasarela digital WOMPI.
     * Ausente = 'efectivo' (backward-compat y valor por defecto al crear).
     */
    paymentMethod?: 'efectivo' | 'wompi';
    /**
     * Nivel de soporte del tenant:
     *  - 'primario': lo atiende AXCYS directamente.
     *  - 'terciario': lo atiende un reseller (usuario de plataforma `userType: 'reseller'`).
     * Ausente = 'primario' (backward-compat y valor por defecto al crear).
     */
    support?: {
        level: 'primario' | 'terciario';
        /** UID del reseller en `platformUsers` cuando `level === 'terciario'`. */
        resellerUid?: string;
        /** Nombre del reseller, denormalizado para mostrarlo sin lecturas extra. */
        resellerName?: string;
    };
    /** Último link de pago WOMPI generado para este tenant (para reenviar / reconciliar). */
    wompiPaymentLink?: {
        id: string;
        url: string;
        amountInCents: number | null;
        currency: string;
        createdAt: string;
        createdByUid: string;
    };
    /** Named Firestore database that holds this tenant's data, e.g. "tenant-acme". */
    databaseId: string;
    ownerUid: string;
    createdAt: string;
    status: TenantStatus;
    branding?: TenantBranding;
    /** @deprecated Tenancy no longer uses subdomains. Kept optional for backward compat during migration. */
    subdomain?: string;
}>;

/**
 * Permissions for the Control Plane (platform operators), independent from tenant permissions.
 */
export const platformPermissionGroups: Record<string, readonly string[]> = {
    tenant: ["read", "create", "update", "delete"],
    plan: ["read", "create", "update", "delete"],
    notification: ["read", "create", "update", "delete"],
    platformUser: ["read", "create", "update", "delete"],
    platformRole: ["read", "create", "update", "delete"],
    stats: ["read"],
    /** Auditoría: ver los logs de acciones (plataforma y tenants). Solo plataforma. */
    audit: ["read"],
    /** Facturación/cobros de tenants (ver estado, registrar pagos, suspender). */
    billing: ["read"],
    /** Pasarela de pago (WOMPI): configurar la integración y el método de cobro por tenant. */
    payments: ["read", "update"],
    /** Branding de la plataforma (logo, favicon, imagen de login). */
    branding: ["update"],
    /** Configuración de la plataforma (facturación automática, etc.). */
    setting: ["update"],
    /** Ubicaciones (países y municipios activos para tenants/mapas). */
    location: ["read", "update"],
    /** Mensajería: configurar integración SMS, cupos por plan y uso por tenant. */
    messaging: ["read", "update"],
    /** WhatsApp: configurar integración (Evolution), salud de instancias y uso por tenant. */
    whatsapp: ["read", "update"],
};

const generatePlatformPermissions = (): readonly string[] => {
    const all: string[] = [];
    for (const module in platformPermissionGroups) {
        platformPermissionGroups[module].forEach(action => all.push(`${module}:${action}`));
    }
    return all as readonly string[];
};

export const availablePlatformPermissions = generatePlatformPermissions();

export type PlatformRole = WithId<{
    name: string;
    permissions: string[];
    status: 'activo' | 'inactivo';
}>;

export type PlatformUser = WithId<{
    firstName: string;
    lastName: string;
    email: string;
    roleId: string;
    avatar?: string;
    status: 'activo' | 'inactivo';
    /**
     * Tipo de operador:
     *  - 'axcys': personal interno de AXCYS (soporte primario).
     *  - 'reseller': revende/atiende tenants (soporte terciario).
     * Ausente = 'axcys' (backward-compat).
     */
    userType?: 'axcys' | 'reseller';
    /** Teléfono de contacto del operador (visible como contacto de soporte). */
    phone?: string;
    /**
     * Correo de soporte propio del reseller (distinto del correo de la cuenta),
     * visible como contacto de soporte en los tenants terciarios. Solo aplica a
     * `userType: 'reseller'`.
     */
    supportEmail?: string;
    /** Sitio web del reseller, visible como contacto de soporte terciario. */
    website?: string;
}>;

/**
 * Entrada de la colección canónica `auditLogs`.
 *
 * Los campos `userEmail`, `source` y `legacy` solo aparecen en las entradas
 * CONSOLIDADAS desde la colección legacy `audit_logs` (ver
 * `src/lib/audit-log-normalize.ts`): el escritor vivo (`logAudit`) no los
 * produce. Son opcionales para que un mismo consumidor pueda leer el histórico
 * y lo nuevo con el mismo tipo.
 */
export type AuditLog = {
    userId: string;
    /** Tenant al que pertenece la acción; `'platform'` para acciones del admin. */
    tenantId?: string;
    /** Categoría del log. Ausente = 'audit' (compat). */
    category?: 'audit' | 'security' | 'system';
    /** Revisado/solucionado desde el visor. */
    resolved?: boolean;
    resolvedBy?: string;
    resolvedAt?: string;
    action: string;
    timestamp: string;
    details?: Record<string, any>;
    ipAddress?: string;
    userAgent?: string;
    geo?: {
        city?: string;
        country?: string;
        region?: string;
        latitude?: number;
        longitude?: number;
    };
    /** Email del actor. Solo lo traen las entradas migradas de `audit_logs`. */
    userEmail?: string;
    /** Procedencia. `'legacy:audit_logs'` ⇒ entrada consolidada, no nativa. */
    source?: string;
    /** Campos del esquema legacy sin equivalente canónico (nada se descarta). */
    legacy?: {
        eventType?: string;
        collectionName?: string;
        documentId?: string;
        extra?: Record<string, any>;
    };
};

export const FieldTypes = ["text", "number", "email", "tel", "textarea", "select", "checkbox", "date"] as const;

export type FormField = {
  id: string;
  name: string;
  label: string;
  type: (typeof FieldTypes)[number];
  placeholder?: string;
  required: boolean;
  minLength?: number;
  maxLength?: number;
  minValue?: number;
  maxValue?: number;
  options?: string[];
};

export type Form = WithId<{
  name: string;
  description: string;
  targetEntity: 'voter' | 'user' | 'campaign';
  fields: FormField[];
  status: 'activo' | 'inactivo';
  trash?: boolean;
}>;
