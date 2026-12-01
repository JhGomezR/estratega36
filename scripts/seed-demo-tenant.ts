/**
 * Seed de datos FICTICIOS para un tenant DEMO (presentación a clientes).
 *
 * NO aprovisiona el tenant: eso se hace antes desde el admin (crea la base
 * dedicada `tenant-{id}`, el usuario admin y las reglas). Este script SOLO llena
 * la base de negocio del tenant con datos de ejemplo (campañas, votantes con
 * geolocalización, equipo, tareas, llamadas, formularios, SMS, escucha social,
 * estrategias IA).
 *
 * Idempotente: usa IDs deterministas (prefijo `demo-`), así re-ejecutar
 * SOBRESCRIBE en vez de duplicar. `--wipe` borra antes los datos de negocio del
 * demo (no toca el rol/usuario admin ni las listas base).
 *
 * Uso (PowerShell / bash), con el service account POR RUTA:
 *   GOOGLE_APPLICATION_CREDENTIALS="D:/Estratega 360/Clave/service-account.json" \
 *     npx tsx scripts/seed-demo-tenant.ts --tenant <tenantId> [--voters 200] [--wipe]
 *
 * Alternativa: FIREBASE_SERVICE_ACCOUNT_KEY='{...json en una linea...}'.
 */

import * as admin from 'firebase-admin';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

// ----------------------------- args -----------------------------
function getArg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const hasFlag = (name: string) => process.argv.includes(`--${name}`);

const tenantId = getArg('tenant');
const VOTERS = Math.max(1, Number(getArg('voters') ?? 200));
const WIPE = hasFlag('wipe');

if (!tenantId) {
  console.error('Falta --tenant <tenantId>. Aprovisiona primero el tenant en el admin.');
  process.exit(1);
}

// ------------------------- init admin SDK ------------------------
if (!admin.apps.length) {
  const saKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (saKey) {
    const parsed = JSON.parse(saKey);
    admin.initializeApp({ credential: admin.credential.cert(parsed), projectId: parsed.project_id });
  } else {
    // Usa GOOGLE_APPLICATION_CREDENTIALS (ruta al service-account.json).
    admin.initializeApp();
  }
}
const controlPlane = admin.firestore(); // base (default)

// --------------------- RNG determinista --------------------------
let _seed = 987654321;
const rnd = () => {
  _seed = (_seed * 1103515245 + 12345) & 0x7fffffff;
  return _seed / 0x7fffffff;
};
const pick = <T>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)];
const int = (min: number, max: number) => Math.floor(min + rnd() * (max - min + 1));
const pad = (n: number, w = 4) => String(n).padStart(w, '0');
const isoDaysFromNow = (days: number) => new Date(Date.now() + days * 86400000).toISOString();

// --------------------- catálogos (Colombia) ----------------------
const COUNTRY = { id: 'co', name: 'Colombia', currency: 'COP', language: 'es', status: 'activo' as const };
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

// ------------------------- helpers IO ----------------------------
type Op = { ref: admin.firestore.DocumentReference; data: any };
async function commitAll(db: Firestore, ops: Op[]) {
  for (let i = 0; i < ops.length; i += 400) {
    const batch = db.batch();
    for (const op of ops.slice(i, i + 400)) batch.set(op.ref, op.data);
    await batch.commit();
  }
}
async function wipeCollection(db: Firestore, name: string) {
  const snap = await db.collection(name).get();
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = db.batch();
    for (const d of snap.docs.slice(i, i + 400)) batch.delete(d.ref);
    await batch.commit();
  }
  return snap.size;
}

// ------------------------------ main -----------------------------
async function main() {
  const tsnap = await controlPlane.collection('tenants').doc(tenantId!).get();
  if (!tsnap.exists) {
    throw new Error(`El tenant "${tenantId}" no existe en (default)/tenants. Aprovisiónalo primero en el admin (plan con TODOS los módulos).`);
  }
  const t = tsnap.data() as { databaseId?: string; displayName?: string; status?: string };
  if (!t.databaseId || t.databaseId === '(default)') {
    throw new Error(`El tenant "${tenantId}" no tiene databaseId válido (¿aprovisionamiento incompleto?).`);
  }
  const db = getFirestore(admin.app(), t.databaseId);
  console.log(`Tenant: ${t.displayName ?? tenantId}  ·  base: ${t.databaseId}  ·  estado: ${t.status}`);

  const BUSINESS = ['campaigns', 'voters', 'tasks', 'calls', 'forms', 'smsMessages', 'keywords', 'socialMentions', 'generatedStrategies', 'countries', 'departments', 'cities'];
  if (WIPE) {
    // Seguro anti-accidente: no vaciar un tenant que no sea demo sin --force.
    if (!tenantId!.toLowerCase().includes('demo') && !hasFlag('force')) {
      throw new Error(`--wipe sobre "${tenantId}" (no parece un tenant demo) requiere --force. Abortado por seguridad.`);
    }
    console.log('Borrando datos de negocio previos (--wipe)…');
    for (const c of BUSINESS) {
      const n = await wipeCollection(db, c);
      if (n) console.log(`  · ${c}: ${n} borrados`);
    }
    // Usuarios/roles demo (NO el admin ni sus listas base).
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

  // 3) Equipo (usuarios demo). 2 coordinadores + 6 promotores.
  const promoterIds: string[] = [];
  const allUserIds: string[] = [];
  const makeUser = (n: number, roleId: 'demo-coordinador' | 'demo-promotor', cityId: string) => {
    const id = `demo-user-${pad(n, 2)}`;
    const firstName = pick(FIRST), lastName = `${pick(LAST)} ${pick(LAST)}`;
    put('users', id, {
      firstName, lastName,
      idType: 'cedula_ciudadania', idNumber: String(int(10000000, 99999999)),
      email: `${firstName}.${lastName.split(' ')[0]}.${n}@demo.local`.toLowerCase().replace(/[^a-z0-9.@]/g, ''),
      phone: `3${int(10, 20)}${int(1000000, 9999999)}`,
      roleId, cityIds: [cityId], campaignIds: [],
      avatar: `https://picsum.photos/seed/${id}/100/100`, status: 'activo',
    });
    allUserIds.push(id);
    if (roleId === 'demo-promotor') promoterIds.push(id);
    return id;
  };
  makeUser(1, 'demo-coordinador', 'bogota');
  makeUser(2, 'demo-coordinador', 'medellin');
  for (let i = 3; i <= 8; i++) makeUser(i, 'demo-promotor', CITIES[i % CITIES.length].id);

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

  // 5) Votantes (con geolocalización para el Mapa de Votantes).
  for (let i = 1; i <= VOTERS; i++) {
    const city = pick(CITIES);
    const id = `demo-voter-${pad(i)}`;
    put('voters', id, {
      firstName: pick(FIRST), lastName: `${pick(LAST)} ${pick(LAST)}`,
      age: int(18, 78), idType: 'cedula_ciudadania', idNumber: String(int(10000000, 1200000000)),
      email: rnd() > 0.6 ? `votante${i}@demo.local` : undefined,
      phone: `3${int(10, 20)}${int(1000000, 9999999)}`,
      countryId: COUNTRY.id, departmentId: city.dept, cityId: city.id,
      vereda: pick(VEREDAS), address: `Cra ${int(1, 120)} # ${int(1, 90)}-${int(1, 99)}`,
      promoterId: pick(promoterIds), campaignId: pick(campaignIds),
      registrationDate: isoDaysFromNow(-int(1, 110)),
      // Dispersión alrededor del centro de la ciudad (~±0.05°).
      latitude: +(city.lat + (rnd() - 0.5) * 0.1).toFixed(6),
      longitude: +(city.lng + (rnd() - 0.5) * 0.1).toFixed(6),
      sector: pick(SECTORS), status: rnd() > 0.1 ? 'activo' : 'inactivo',
    });
  }

  // 6) Tareas.
  const TASK_STATUS = ['pendiente', 'en_curso', 'finalizada', 'archivada'] as const;
  const TASK_PRIO = ['normal', 'alta', 'urgente'] as const;
  for (let i = 1; i <= 30; i++) {
    put('tasks', `demo-task-${pad(i)}`, {
      title: pick(['Puerta a puerta', 'Reunión con líderes', 'Volanteo', 'Llamadas de confirmación', 'Capacitación de testigos', 'Logística evento']) + ` — ${pick(SECTORS)}`,
      description: 'Actividad de campaña (demo).',
      assignedToId: pick(allUserIds), startDate: isoDaysFromNow(-int(0, 20)), dueDate: isoDaysFromNow(int(1, 25)),
      status: pick([...TASK_STATUS]), priority: pick([...TASK_PRIO]),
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

  // 8) Formularios.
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

  // 10) Escucha social (keywords + menciones).
  const SOURCES = ['facebook', 'twitter', 'instagram'] as const;
  const SENT = ['positive', 'negative', 'neutral'] as const;
  put('keywords', 'demo-kw-1', { keyword: 'nuestro candidato', source: 'twitter', status: 'active' });
  put('keywords', 'demo-kw-2', { keyword: 'propuesta de seguridad', source: 'facebook', status: 'active' });
  for (let i = 1; i <= 40; i++) {
    const city = pick(CITIES);
    put('socialMentions', `demo-mention-${pad(i)}`, {
      keywordId: pick(['demo-kw-1', 'demo-kw-2']), source: pick([...SOURCES]),
      content: pick(['Me gusta la propuesta de empleo joven.', 'No estoy de acuerdo con el plan de movilidad.', 'Buen evento en el parque hoy.', '¿Alguien sabe la agenda de esta semana?']),
      author: `@ciudadano${i}`, url: `https://ejemplo.local/post/${i}`, timestamp: isoDaysFromNow(-int(0, 14)),
      sentiment: pick([...SENT]),
      latitude: +(city.lat + (rnd() - 0.5) * 0.1).toFixed(6), longitude: +(city.lng + (rnd() - 0.5) * 0.1).toFixed(6),
    });
  }

  // 11) Estrategia IA (ejemplo para el módulo de Análisis).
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

  console.log('\n✅ Seed demo completado:');
  console.log(`   ${CITIES.length} ciudades · ${allUserIds.length} usuarios · ${CAMPAIGNS.length} campañas`);
  console.log(`   ${VOTERS} votantes (con geo) · 30 tareas · 60 llamadas · 1 formulario`);
  console.log(`   12 SMS (cupo ${month}: ${smsSent}) · 40 menciones sociales · 1 estrategia IA`);
  console.log('\nNota: el flujo de WhatsApp vive en Postgres (no Firestore); si quieres un flujo demo publicado, lo sembramos aparte.');
}

main().then(() => process.exit(0)).catch((e) => { console.error('\n❌ Error:', e?.message || e); process.exit(1); });
