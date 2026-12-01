/**
 * Generación de DATOS FICTICIOS para un tenant demo. Lógica pura de servidor:
 * recibe un cliente Admin Firestore (la base del tenant) y lo llena con datos de
 * ejemplo colombianos. La invoca el Server Action `seedDemoTenant` (admin).
 *
 * Idempotente: IDs deterministas (prefijo `demo-`) → re-ejecutar sobrescribe.
 * `wipe` borra antes las colecciones de negocio (no toca rol/usuario admin ni
 * las listas base). El guard "solo tenants demo" vive en el Server Action.
 */

import type { Firestore, DocumentReference } from 'firebase-admin/firestore';

// --------------------- RNG determinista --------------------------
function makeRng(seedInit = 987654321) {
  let s = seedInit;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

const COUNTRY = { id: 'co', name: 'Colombia', currency: 'COP', language: 'es' };
const DEPARTMENTS = [
  { id: 'cundinamarca', name: 'Cundinamarca' },
  { id: 'antioquia', name: 'Antioquia' },
  { id: 'valle', name: 'Valle del Cauca' },
  { id: 'atlantico', name: 'Atlántico' },
];
const CITIES = [
  { id: 'bogota', name: 'Bogotá D.C.', dept: 'cundinamarca', lat: 4.711, lng: -74.0721 },
  { id: 'soacha', name: 'Soacha', dept: 'cundinamarca', lat: 4.5794, lng: -74.2168 },
  { id: 'medellin', name: 'Medellín', dept: 'antioquia', lat: 6.2442, lng: -75.5736 },
  { id: 'envigado', name: 'Envigado', dept: 'antioquia', lat: 6.1699, lng: -75.5833 },
  { id: 'cali', name: 'Santiago de Cali', dept: 'valle', lat: 3.4516, lng: -76.532 },
  { id: 'barranquilla', name: 'Barranquilla', dept: 'atlantico', lat: 10.9685, lng: -74.7813 },
];
const SECTORS = ['Norte', 'Sur', 'Oriente', 'Occidente', 'Centro'];
const VEREDAS = ['El Rosal', 'La Esperanza', 'San José', 'Villa Nueva', 'El Progreso', 'Las Acacias'];
const FIRST = ['María', 'José', 'Luis', 'Ana', 'Carlos', 'Laura', 'Andrés', 'Diana', 'Jorge', 'Paola', 'Felipe', 'Sandra', 'Camilo', 'Luz', 'Óscar', 'Yuli', 'Diego', 'Nubia', 'Juan', 'Marcela'];
const LAST = ['García', 'Rodríguez', 'Martínez', 'López', 'González', 'Hernández', 'Ramírez', 'Torres', 'Díaz', 'Vargas', 'Castro', 'Rojas', 'Moreno', 'Gómez', 'Muñoz', 'Suárez', 'Ortiz', 'Patiño', 'Cardona', 'Mejía'];

const BUSINESS_COLLECTIONS = ['campaigns', 'voters', 'tasks', 'calls', 'forms', 'smsMessages', 'keywords', 'socialMentions', 'generatedStrategies', 'countries', 'departments', 'cities'];

type Op = { ref: DocumentReference; data: any };

async function commitAll(db: Firestore, ops: Op[]) {
  for (let i = 0; i < ops.length; i += 400) {
    const batch = db.batch();
    for (const op of ops.slice(i, i + 400)) batch.set(op.ref, op.data);
    await batch.commit();
  }
}

async function wipeCollection(db: Firestore, name: string): Promise<number> {
  const snap = await db.collection(name).get();
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = db.batch();
    for (const d of snap.docs.slice(i, i + 400)) batch.delete(d.ref);
    await batch.commit();
  }
  return snap.size;
}

export interface SeedOptions {
  /** Número de votantes a generar (con geolocalización). */
  voters?: number;
  /** Borra las colecciones de negocio antes de sembrar. */
  wipe?: boolean;
}

export interface SeedResult {
  summary: string;
  counts: Record<string, number>;
}

/** Siembra datos demo en la base `db` (la del tenant). SOLO servidor. */
export async function seedDemoData(db: Firestore, opts: SeedOptions = {}): Promise<SeedResult> {
  const VOTERS = Math.max(1, Math.min(2000, Math.floor(opts.voters ?? 200)));
  const rnd = makeRng();
  const pick = <T>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)];
  const int = (min: number, max: number) => Math.floor(min + rnd() * (max - min + 1));
  const pad = (n: number, w = 4) => String(n).padStart(w, '0');
  const isoDaysFromNow = (days: number) => new Date(Date.now() + days * 86400000).toISOString();

  if (opts.wipe) {
    for (const c of BUSINESS_COLLECTIONS) await wipeCollection(db, c);
    const us = await db.collection('users').get();
    const rs = await db.collection('roles').get();
    const del = [...us.docs, ...rs.docs].filter((d) => d.id.startsWith('demo-'));
    for (let i = 0; i < del.length; i += 400) {
      const b = db.batch();
      del.slice(i, i + 400).forEach((d) => b.delete(d.ref));
      await b.commit();
    }
  }

  const ops: Op[] = [];
  const put = (col: string, id: string, data: any) => ops.push({ ref: db.collection(col).doc(id), data });

  // 1) Catálogo de ubicaciones.
  put('countries', COUNTRY.id, { name: COUNTRY.name, currency: COUNTRY.currency, language: COUNTRY.language, status: 'activo' });
  for (const d of DEPARTMENTS) put('departments', d.id, { name: d.name, status: 'activo', parentCountryId: COUNTRY.id });
  for (const c of CITIES) put('cities', c.id, { name: c.name, latitude: c.lat, longitude: c.lng, status: 'activo', parentDepartmentId: c.dept });

  // 2) Roles demo (admin ya existe del aprovisionamiento).
  put('roles', 'demo-coordinador', {
    name: 'Coordinador', status: 'activo',
    permissions: ['campaign:read', 'voter:read', 'voter:create', 'voter:update', 'user:read', 'task:read', 'task:create', 'task:update', 'call:read', 'call:create', 'report:read'],
  });
  put('roles', 'demo-promotor', {
    name: 'Promotor', status: 'activo',
    permissions: ['voter:read', 'voter:create', 'voter:update', 'call:read', 'call:create'],
  });

  // 3) Equipo (usuarios demo) formando una RED DE REFERIDOS de varios niveles,
  //    base del Mapa de Red: Campaña → Coordinador → Promotor → (sub)Promotor.
  //    Cada usuario pertenece a una campaña (`campaignIds`) y cuelga de su
  //    `parentId` (quién lo trajo). Los votantes cuelgan de su promotor.
  const C1 = 'demo-campaign-1'; // Alcaldía — campaña del coordinador 1
  const C2 = 'demo-campaign-2'; // Gobernación — campaña del coordinador 2
  const promoterIds: string[] = [];
  const allUserIds: string[] = [];
  /** campaignId por usuario (para que el votante herede la campaña de su promotor). */
  const userCampaign: Record<string, string> = {};
  const makeUser = (
    n: number,
    roleId: 'demo-coordinador' | 'demo-promotor',
    cityId: string,
    campaignId: string,
    parentId?: string,
  ) => {
    const id = `demo-user-${pad(n, 2)}`;
    const firstName = pick(FIRST);
    const lastName = `${pick(LAST)} ${pick(LAST)}`;
    put('users', id, {
      firstName, lastName,
      idType: 'cedula_ciudadania', idNumber: String(int(10000000, 99999999)),
      email: `${firstName}.${lastName.split(' ')[0]}.${n}@demo.local`.toLowerCase().replace(/[^a-z0-9.@]/g, ''),
      phone: `3${int(10, 20)}${int(1000000, 9999999)}`,
      roleId, cityIds: [cityId], campaignIds: [campaignId],
      ...(parentId ? { parentId } : {}),
      avatar: `https://picsum.photos/seed/${id}/100/100`, status: 'activo',
    });
    allUserIds.push(id);
    userCampaign[id] = campaignId;
    if (roleId === 'demo-promotor') promoterIds.push(id);
  };
  // Dos ramas (una por campaña activa), con un sub-nivel de promotor cada una.
  makeUser(1, 'demo-coordinador', 'bogota', C1);                      // raíz campaña 1
  makeUser(2, 'demo-coordinador', 'medellin', C2);                    // raíz campaña 2
  makeUser(3, 'demo-promotor', 'bogota', C1, 'demo-user-01');
  makeUser(4, 'demo-promotor', 'soacha', C1, 'demo-user-01');
  makeUser(5, 'demo-promotor', 'bogota', C1, 'demo-user-03');         // sub-nivel (bajo 03)
  makeUser(6, 'demo-promotor', 'medellin', C2, 'demo-user-02');
  makeUser(7, 'demo-promotor', 'envigado', C2, 'demo-user-02');
  makeUser(8, 'demo-promotor', 'cali', C2, 'demo-user-06');           // sub-nivel (bajo 06)

  // 4) Campañas.
  const CAMPAIGNS = [
    { id: 'demo-campaign-1', name: 'Alcaldía 2027 — Ciudad Capital', type: 'alcaldia', status: 'En Campaña', progress: 62 },
    { id: 'demo-campaign-2', name: 'Gobernación — Región Centro', type: 'gobernacion', status: 'En Campaña', progress: 38 },
    { id: 'demo-campaign-3', name: 'Concejo — Piloto Barrial', type: 'alcaldia', status: 'Futura', progress: 10 },
  ];
  for (const c of CAMPAIGNS) {
    put('campaigns', c.id, {
      name: c.name,
      description: `Campaña de demostración (${c.name}). Datos ficticios para presentación.`,
      campaignType: c.type, hasInvestors: false, goal: 'Maximizar intención de voto y cobertura territorial.',
      startDate: isoDaysFromNow(-120), endDate: isoDaysFromNow(90), status: c.status, progress: c.progress,
    });
  }
  const campaignIds = CAMPAIGNS.map((c) => c.id);

  // 5) Votantes con geolocalización (Mapa de Votantes) colgando de un promotor
  //    (Mapa de Red). El votante HEREDA la campaña de su promotor para que
  //    aparezca en la rama correcta del grafo.
  for (let i = 1; i <= VOTERS; i++) {
    const city = pick(CITIES);
    const hasEmail = rnd() > 0.6;
    const promoterId = pick(promoterIds);
    put('voters', `demo-voter-${pad(i)}`, {
      firstName: pick(FIRST), lastName: `${pick(LAST)} ${pick(LAST)}`,
      age: int(18, 78), idType: 'cedula_ciudadania', idNumber: String(int(10000000, 1200000000)),
      // Firestore rechaza `undefined`: solo incluimos email cuando existe.
      ...(hasEmail ? { email: `votante${i}@demo.local` } : {}),
      phone: `3${int(10, 20)}${int(1000000, 9999999)}`,
      countryId: COUNTRY.id, departmentId: city.dept, cityId: city.id,
      vereda: pick(VEREDAS), address: `Cra ${int(1, 120)} # ${int(1, 90)}-${int(1, 99)}`,
      promoterId, campaignId: userCampaign[promoterId] ?? pick(campaignIds),
      registrationDate: isoDaysFromNow(-int(1, 110)),
      latitude: +(city.lat + (rnd() - 0.5) * 0.1).toFixed(6),
      longitude: +(city.lng + (rnd() - 0.5) * 0.1).toFixed(6),
      sector: pick(SECTORS), status: rnd() > 0.1 ? 'activo' : 'inactivo',
    });
  }

  // 6) Tareas.
  const TASK_STATUS = ['pendiente', 'en_curso', 'finalizada', 'archivada'];
  const TASK_PRIO = ['normal', 'alta', 'urgente'];
  for (let i = 1; i <= 30; i++) {
    put('tasks', `demo-task-${pad(i)}`, {
      title: `${pick(['Puerta a puerta', 'Reunión con líderes', 'Volanteo', 'Llamadas de confirmación', 'Capacitación de testigos', 'Logística evento'])} — ${pick(SECTORS)}`,
      description: 'Actividad de campaña (demo).',
      assignedToId: pick(allUserIds), startDate: isoDaysFromNow(-int(0, 20)), dueDate: isoDaysFromNow(int(1, 25)),
      status: pick(TASK_STATUS), priority: pick(TASK_PRIO),
    });
  }

  // 7) Llamadas.
  for (let i = 1; i <= 60; i++) {
    const attended = rnd() > 0.4;
    put('calls', `demo-call-${pad(i)}`, {
      voterId: `demo-voter-${pad(int(1, VOTERS))}`, userId: pick(allUserIds),
      status: attended ? 'atendida' : 'pendiente', status_call: 'activo',
      callDate: isoDaysFromNow(-int(0, 30)), attempts: int(1, 4),
      details: attended ? pick(['Interesado', 'Pide información', 'Apoya la campaña', 'Volver a llamar']) : 'Sin respuesta',
    });
  }

  // 8) Formulario.
  put('forms', 'demo-form-registro', {
    name: 'Registro de simpatizante', description: 'Captura rápida en territorio (demo).', targetEntity: 'voter', status: 'activo',
    fields: [
      { id: 'f1', name: 'nombre', label: 'Nombre completo', type: 'text', required: true },
      { id: 'f2', name: 'cedula', label: 'Cédula', type: 'number', required: true },
      { id: 'f3', name: 'telefono', label: 'Teléfono', type: 'tel', required: true },
      { id: 'f4', name: 'barrio', label: 'Barrio/Vereda', type: 'text', required: false },
      { id: 'f5', name: 'apoya', label: '¿Apoya la campaña?', type: 'checkbox', required: false },
    ],
  });

  // 9) SMS (historial + cupo del mes).
  const month = new Date().toISOString().slice(0, 7);
  let smsSent = 0;
  for (let i = 1; i <= 12; i++) {
    const recipients = int(50, 800);
    smsSent += recipients;
    put('smsMessages', `demo-sms-${pad(i)}`, {
      content: pick(['Hola {{nombre}}, te esperamos este sábado en la plaza. ¡Cuenta con nosotros!', 'Recuerda tu puesto de votación. Más info en el enlace.', 'Gracias por tu apoyo. Juntos hacemos el cambio.']),
      personalized: rnd() > 0.5, type: 'immediate', audience: `${pick(CITIES).name} — ${pick(SECTORS)}`,
      recipientsCount: recipients, estimatedMessages: recipients, actualMessages: recipients,
      status: 'sent', createdByUid: 'demo-user-01', createdAt: isoDaysFromNow(-int(0, 28)),
    });
  }
  put('messaging', `usage-${month}`, { month, smsReserved: smsSent, smsSent });

  // 10) Escucha social.
  const SOURCES = ['facebook', 'twitter', 'instagram'];
  const SENT = ['positive', 'negative', 'neutral'];
  put('keywords', 'demo-kw-1', { keyword: 'nuestro candidato', source: 'twitter', status: 'active' });
  put('keywords', 'demo-kw-2', { keyword: 'propuesta de seguridad', source: 'facebook', status: 'active' });
  for (let i = 1; i <= 40; i++) {
    const city = pick(CITIES);
    put('socialMentions', `demo-mention-${pad(i)}`, {
      keywordId: pick(['demo-kw-1', 'demo-kw-2']), source: pick(SOURCES),
      content: pick(['Me gusta la propuesta de empleo joven.', 'No estoy de acuerdo con el plan de movilidad.', 'Buen evento en el parque hoy.', '¿Alguien sabe la agenda de esta semana?']),
      author: `@ciudadano${i}`, url: `https://ejemplo.local/post/${i}`, timestamp: isoDaysFromNow(-int(0, 14)),
      sentiment: pick(SENT),
      latitude: +(city.lat + (rnd() - 0.5) * 0.1).toFixed(6), longitude: +(city.lng + (rnd() - 0.5) * 0.1).toFixed(6),
    });
  }

  // 11) Estrategia IA.
  put('generatedStrategies', 'demo-strategy-1', {
    campaignId: 'demo-campaign-1', generatedAt: isoDaysFromNow(-5), status: 'active',
    inputs: { campaignData: 'Alcaldía, ciudad capital, electorado urbano joven.', lugar: 'Ciudad Capital', objectives: 'Subir recordación y cobertura en el sur.', resourceConstraints: 'Presupuesto medio, 3 meses.' },
    outputs: {
      diagnostico: 'Fortaleza en el norte, oportunidad en el sur y periferia.',
      marca: 'Cercanía y gestión. Tono optimista.',
      audiencia: 'Jóvenes 18-29 y madres cabeza de hogar.',
      operacion: 'Puerta a puerta + eventos barriales + SMS segmentado.',
      consistencia: 'Mensaje único en todos los canales.',
      microtargeting: 'Sur y occidente por sectores con baja afiliación.',
      recomendaciones: 'Reforzar testigos y logística el último mes.',
      riesgos: 'Abstención juvenil; mitigar con contenido en redes.',
    },
  });

  await commitAll(db, ops);

  const counts = {
    ciudades: CITIES.length, usuarios: allUserIds.length, campañas: CAMPAIGNS.length,
    votantes: VOTERS, tareas: 30, llamadas: 60, formularios: 1, sms: 12, menciones: 40, estrategias: 1,
  };
  const summary = `${VOTERS} votantes, ${allUserIds.length} usuarios, ${CAMPAIGNS.length} campañas, 30 tareas, 60 llamadas, 12 SMS (cupo ${month}: ${smsSent}), 40 menciones, 1 estrategia.`;
  return { summary, counts };
}
