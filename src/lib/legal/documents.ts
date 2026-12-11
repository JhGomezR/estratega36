/**
 * @fileoverview Metadatos legales por país y CONTENIDO SEMILLA (v1) de los
 * documentos que el administrador del tenant debe ACEPTAR antes de usar la
 * plataforma.
 *
 * A partir de esta versión, los documentos son EDITABLES y VERSIONADOS en
 * plataforma: el contenido vivo se almacena en Firestore (Control Plane) y se
 * replica a la base de cada tenant al publicar/activar. Este archivo solo
 * aporta: (a) los metadatos de cada país (ley, autoridad, derechos, nota de
 * datos sensibles) que alimentan las VARIABLES de render, y (b) el CONTENIDO
 * SEMILLA en HTML (`SEED_LEGAL_DOCS`) con el que se inicializa el catálogo la
 * primera vez. Tras la inicialización, la fuente de verdad es Firestore.
 *
 * Decisiones de contenido (pedidas por el dueño del producto):
 *  - Los datos tratados son de MANEJO ESPECIAL (categoría especial / sensibles):
 *    incluyen afiliación u opinión política de los titulares.
 *  - El ÚNICO responsable del tratamiento es el CLIENTE (cada tenant).
 *  - La recolección en el módulo CASEO (casa a casa) es responsabilidad
 *    EXCLUSIVA del cliente, que organiza y dirige a su equipo de campo.
 *  - AXCYS CONSULTORÍA Y SERVICIOS DIGITALES S.A.S. actúa solo como encargado
 *    (proveedor tecnológico) y queda EXIMIDA de responsabilidad.
 *  - La infraestructura se apoya en proveedores de nube (Google, AWS o Azure).
 *    No se nombra el motor de base de datos específico.
 *
 * Los textos son PLANTILLAS: se parametrizan con variables {{...}} (ver
 * `src/lib/legal/render.ts`) y NO sustituyen la asesoría de un abogado local.
 */

/** Razón social del operador de la plataforma. */
export const PROVIDER_LEGAL_NAME = 'AXCYS CONSULTORÍA Y SERVICIOS DIGITALES S.A.S.';
/** Identificación tributaria del operador (dato público de la empresa). */
export const PROVIDER_NIT = '902102510-5';
/** Correo de contacto para asuntos de datos personales (dato público). */
export const PROVIDER_CONTACT_EMAIL = 'legal@axcys.com.co';
/** Nombre comercial del producto. */
export const PRODUCT_NAME = 'Estratega 360';

export type LegalCountryCode = 'CO' | 'MX' | 'AR' | 'SV' | 'GT';
export type LegalDocKind = 'consentimiento' | 'contrato';

/** Tipos de documento que componen el paquete legal de cada país. */
export const LEGAL_DOC_KINDS: readonly LegalDocKind[] = ['consentimiento', 'contrato'];

export interface LegalCountry {
  code: LegalCountryCode;
  name: string;
  /** Ley/marco de protección de datos aplicable. */
  law: string;
  /** Autoridad de control (o nota si no existe). */
  authority: string;
  /** Nombre local del conjunto de derechos del titular. */
  rights: string;
  /** Nota sobre la base de consentimiento para datos sensibles/políticos. */
  consentNote: string;
}

/** Países habilitados para la expansión (Colombia + objetivos 2027). */
export const LEGAL_COUNTRIES: readonly LegalCountry[] = [
  {
    code: 'CO',
    name: 'Colombia',
    law: 'la Ley Estatutaria 1581 de 2012 y el Decreto 1377 de 2013 (Habeas Data)',
    authority: 'Superintendencia de Industria y Comercio (SIC)',
    rights: 'derechos de conocer, actualizar, rectificar y suprimir, y revocar la autorización',
    consentNote:
      'Los datos de naturaleza política son datos sensibles (art. 5), por lo que su tratamiento exige autorización previa, expresa e informada del titular y es facultativo responder.',
  },
  {
    code: 'MX',
    name: 'México',
    law: 'la Ley Federal de Protección de Datos Personales en Posesión de los Particulares (vigente desde el 21 de marzo de 2025)',
    authority: 'Secretaría Anticorrupción y Buen Gobierno (órgano "Transparencia para el Pueblo")',
    rights: 'derechos ARCO (Acceso, Rectificación, Cancelación y Oposición) y la revocación del consentimiento',
    consentNote:
      'La ideología y la afiliación política son datos personales sensibles; su tratamiento requiere consentimiento expreso del titular y un aviso de privacidad conforme a la ley.',
  },
  {
    code: 'AR',
    name: 'Argentina',
    law: 'la Ley 25.326 de Protección de los Datos Personales',
    authority: 'Agencia de Acceso a la Información Pública (AAIP)',
    rights: 'derechos de acceso, rectificación, actualización y supresión',
    consentNote:
      'Las opiniones políticas son datos sensibles (art. 2); nadie puede ser obligado a proporcionarlos y su tratamiento requiere consentimiento expreso e informado.',
  },
  {
    code: 'SV',
    name: 'El Salvador',
    law: 'la Ley para la Protección de Datos Personales (Decreto Legislativo N.º 144 de 2024)',
    authority: 'autoridad de control designada por la Ley de Protección de Datos Personales',
    rights: 'derechos de acceso, rectificación, cancelación, oposición y portabilidad',
    consentNote:
      'Los datos sensibles —incluida la afiliación u opinión política— requieren el consentimiento por escrito del titular para su tratamiento.',
  },
  {
    code: 'GT',
    name: 'Guatemala',
    law: 'la garantía constitucional de Habeas Data y la Ley de Acceso a la Información Pública (Decreto 57-2008), a falta de una ley general de protección de datos',
    authority: 'autoridad competente conforme al marco vigente (no existe aún una autoridad especializada de datos)',
    rights: 'derechos de acceso, rectificación y oposición reconocidos por el marco vigente',
    consentNote:
      'Aun sin ley general de protección de datos, el tratamiento de datos políticos se realiza bajo consentimiento informado del titular como buena práctica y obligación contractual.',
  },
];

export function getLegalCountry(code: LegalCountryCode): LegalCountry {
  return LEGAL_COUNTRIES.find((c) => c.code === code) ?? LEGAL_COUNTRIES[0];
}

/** docKey del catálogo en el Control Plane: `${country}-${kind}` en minúsculas. */
export function legalCatalogKey(country: LegalCountryCode, kind: LegalDocKind): string {
  return `${country}-${kind}`.toLowerCase();
}

/** Id del registro de aceptación en la base del tenant: `${kind}-v${version}`. */
export function tenantAcceptanceId(kind: LegalDocKind, version: number): string {
  return `${kind}-v${version}`;
}

/** Semilla de un documento del catálogo. */
export interface SeedLegalDoc {
  country: LegalCountryCode;
  kind: LegalDocKind;
  title: string;
  html: string;
}

// ---------------------------------------------------------------------------
// CONTENIDO SEMILLA (v1) — HTML con variables {{...}}. Mismo cuerpo base para
// todos los países; las diferencias por país entran por variables ({{ley}},
// {{autoridad}}, {{derechos}}, {{notaSensibles}}, {{pais}}). Tras sembrar, cada
// país/documento se edita y versiona de forma independiente en /admin/legal.
// ---------------------------------------------------------------------------

const CONSENT_HTML_BASE = `
<h2>1. Objeto</h2>
<p>Este documento regula el consentimiento y la política de tratamiento de datos personales de <strong>manejo especial</strong> aplicable al uso de {{producto}} por parte de <strong>{{razonSocial}}</strong> ("el CLIENTE") en {{pais}}.</p>

<h2>2. Marco legal aplicable</h2>
<p>El tratamiento de datos personales se rige por {{ley}}. La autoridad de referencia es {{autoridad}}. Cuando corresponda por el origen del titular, se observarán además los estándares internacionales aplicables (GDPR, CCPA/CPRA, LGPD).</p>

<h2>3. Definiciones</h2>
<ul>
<li><strong>Dato personal:</strong> información vinculada o asociable a una persona natural determinada o determinable.</li>
<li><strong>Dato sensible / de manejo especial:</strong> aquel que afecta la intimidad o cuyo uso indebido puede generar discriminación, incluida la <strong>afiliación u opinión política</strong>.</li>
<li><strong>Titular:</strong> persona natural cuyos datos son objeto de tratamiento.</li>
<li><strong>Responsable:</strong> quien decide sobre la base de datos y el tratamiento. <strong>Encargado:</strong> quien trata datos por cuenta del responsable.</li>
<li><strong>Autorización:</strong> consentimiento previo, expreso e informado del titular.</li>
<li><strong>Tratamiento:</strong> cualquier operación sobre datos personales (recolección, almacenamiento, uso, circulación, transmisión, transferencia o supresión).</li>
</ul>

<h2>4. Principios</h2>
<p>Los datos se tratan conforme a los principios de legalidad, finalidad, libertad, veracidad o calidad, transparencia, acceso y circulación restringida, seguridad y confidencialidad. Cuando aplique, se observan además la minimización, la limitación del plazo de conservación y la responsabilidad proactiva.</p>

<h2>5. Datos de manejo especial</h2>
<p>La información gestionada en {{producto}} puede incluir datos personales de <strong>manejo especial</strong> (categoría especial / sensibles), en particular la afiliación o la opinión política de los titulares. {{notaSensibles}} El CLIENTE reconoce esta naturaleza y se obliga a tratarlos con el estándar reforzado de seguridad y consentimiento que exige la normativa.</p>

<h2>6. Roles: responsable y encargado</h2>
<p>El <strong>CLIENTE es el RESPONSABLE</strong> del tratamiento: decide las finalidades y los medios, y define qué datos se recogen y con qué base legal. {{proveedor}}, operador de {{producto}}, actúa como <strong>ENCARGADO</strong> con un rol estrictamente limitado a operar la plataforma por instrucción del CLIENTE; no usa los datos para finalidades propias ni los mezcla con los de otros clientes.</p>

<h2>7. Responsabilidad exclusiva del cliente</h2>
<p>El CLIENTE ({{razonSocial}}) es el ÚNICO y EXCLUSIVO responsable del tratamiento de los datos que ingresa, administra o recolecta a través de {{producto}}, incluyendo:</p>
<ul>
<li>decidir qué datos se recogen, con qué finalidad y bajo qué base legal;</li>
<li>obtener de cada titular la autorización previa, expresa e informada, en especial para los datos de manejo especial (políticos);</li>
<li>garantizar la veracidad, actualización y licitud de la información;</li>
<li>organizar y dirigir a su propio equipo de campo. En particular, la recolección mediante el módulo <strong>CASEO</strong> (trabajo casa a casa / rutas de campo) es responsabilidad EXCLUSIVA del CLIENTE, quien dispone, instruye y supervisa a las personas que la realizan;</li>
<li>atender las solicitudes de los titulares y los requerimientos de las autoridades.</li>
</ul>

<h2>8. Exención de responsabilidad de {{proveedor}}</h2>
<p>{{proveedor}} NO es responsable, y queda EXIMIDA de toda responsabilidad, por: el uso que el CLIENTE haga de la plataforma y de los datos; la forma, los medios y la legalidad con que el CLIENTE recolecta, carga o trata los datos (incluido el trabajo de campo del módulo Caseo); la falta de autorización de los titulares o el incumplimiento normativo por parte del CLIENTE; y las decisiones políticas, electorales o estratégicas que el CLIENTE adopte con base en la información. El CLIENTE mantendrá indemne a {{proveedor}} frente a cualquier reclamación, sanción o perjuicio derivado del incumplimiento de sus obligaciones como responsable.</p>

<h2>9. Finalidades y conservación</h2>
<p>Los datos se tratan para la gestión de campañas del CLIENTE: administración de votantes y simpatizantes, organización territorial, trabajo de campo (Caseo), comunicaciones autorizadas y análisis. El CLIENTE define los plazos de conservación según su base legal y debe suprimir o anonimizar los datos cuando cese la finalidad o se revoque la autorización, salvo deber legal de conservación.</p>

<h2>10. Autorización de los titulares</h2>
<p>El CLIENTE debe recolectar los datos con autorización previa, expresa e informada del titular, y conservar la prueba de dicha autorización. Para los datos de manejo especial es facultativo responder y se requiere consentimiento reforzado conforme a {{ley}}.</p>

<h2>11. Derechos de los titulares</h2>
<p>Los titulares podrán ejercer ante el CLIENTE sus {{derechos}}. El CLIENTE habilita y atiende los canales para su ejercicio dentro de los plazos legales; {{producto}} provee herramientas para localizar, exportar y suprimir la información de un titular a solicitud del CLIENTE.</p>

<h2>12. Encargado y contacto</h2>
<p>Encargado del tratamiento (proveedor tecnológico): {{proveedor}}, NIT ${PROVIDER_NIT}, correo ${PROVIDER_CONTACT_EMAIL}. Su actuación se limita a operar {{producto}} por cuenta e instrucciones del CLIENTE, bajo deberes de confidencialidad y seguridad.</p>

<h2>13. Datos de la cuenta del administrador (AXCYS como responsable)</h2>
<p>Respecto de los datos personales del administrador y de los usuarios de la cuenta del CLIENTE que {{proveedor}} trata para crear y operar la cuenta, facturar y prestar soporte (nombre, correo, teléfono y datos de facturación), {{proveedor}} actúa como <strong>RESPONSABLE</strong>. Estos datos se tratan con la finalidad de prestar, facturar y dar soporte al servicio; el titular puede ejercer sus {{derechos}} escribiendo a ${PROVIDER_CONTACT_EMAIL}. Esta función es independiente del rol de ENCARGADO que {{proveedor}} tiene sobre los datos de los titulares/votantes que gestiona el CLIENTE.</p>

<h2>14. Transferencias y transmisiones internacionales</h2>
<p>Algunos proveedores tecnológicos pueden tratar datos fuera del país. Las transmisiones a encargados se realizan bajo contrato y con garantías adecuadas conforme a {{ley}} y a los estándares aplicables. La región de datos configurada para el CLIENTE es {{regionDatos}}.</p>

<h2>15. Seguridad de la información</h2>
<p>{{producto}} aplica medidas de seguridad apropiadas: <strong>cifrado de grado militar de la información en reposo</strong> y <strong>cifrado en tránsito (TLS)</strong> en todas las etapas, control de acceso por roles y aislamiento de la información de cada cliente. La infraestructura se apoya en proveedores de nube de reconocido prestigio (Google, Amazon Web Services —AWS— o Microsoft Azure), que cumplen estándares internacionales de seguridad.</p>

<h2>16. Supresión y purga definitiva (hard delete)</h2>
<p>Cuando finalice la campaña o termine la relación contractual, el CLIENTE puede solicitar —o {{proveedor}} ejecutar por terminación del servicio o por instrucción del CLIENTE— la <strong>supresión definitiva (hard delete)</strong> de los datos. Dicha supresión elimina de forma <strong>irreversible</strong> la base de datos dedicada del CLIENTE y toda la información que contiene (votantes, usuarios, rutas de campo y configuraciones), elimina las cuentas de acceso asociadas y programa la expiración de esos datos en las copias de seguridad, sin perjuicio de los deberes legales de conservación que pudieran aplicar.</p>

<h2>17. Cambios y versión</h2>
<p>{{proveedor}} puede actualizar estos documentos para reflejar cambios legales o de proceso. Cada cambio genera una <strong>nueva versión</strong> que se almacena, y el CLIENTE deberá <strong>aceptarla nuevamente</strong> para seguir usando la plataforma.</p>

<h2>18. Aceptación</h2>
<p>Al aceptar, {{representante}}, en representación de {{razonSocial}}, declara conocer y aceptar esta política y asumir la responsabilidad exclusiva por el tratamiento de los datos conforme a la normativa de {{pais}}{{fechaAceptacion}}.</p>
`.trim();

const CONTRACT_HTML_BASE = `
<h2>1. Partes</h2>
<p>Por una parte, {{proveedor}} ("EL PROVEEDOR"), NIT ${PROVIDER_NIT}, operador de la plataforma {{producto}}; por la otra, <strong>{{razonSocial}}</strong>, representada por {{representante}} ("EL CLIENTE").</p>

<h2>2. Objeto del contrato</h2>
<p>EL PROVEEDOR concede a EL CLIENTE el acceso y uso de {{producto}} como herramienta de gestión de campañas, en la modalidad de software como servicio (SaaS), según el plan contratado.</p>

<h2>3. Uso aceptable</h2>
<p>EL CLIENTE se obliga a usar la plataforma conforme a {{ley}} y a no emplearla para fines ilícitos, fraudulentos o contrarios a los derechos de terceros. EL CLIENTE es el único responsable de las cuentas de sus usuarios y de la actividad realizada bajo ellas.</p>

<h2>4. Datos de manejo especial</h2>
<p>La información tratada puede incluir datos de manejo especial (políticos). {{notaSensibles}} EL CLIENTE, como responsable, asume el estándar reforzado de consentimiento y seguridad exigido por la normativa.</p>

<h2>5. Responsabilidad exclusiva del cliente</h2>
<p>EL CLIENTE es el ÚNICO responsable del tratamiento de los datos que ingresa, administra o recolecta, incluida la recolección de campo del módulo <strong>CASEO</strong>, que organiza y dirige con su propio equipo. EL CLIENTE obtiene las autorizaciones de los titulares y garantiza la licitud de la información.</p>

<h2>6. Limitación y exención de responsabilidad de {{proveedor}}</h2>
<p>{{proveedor}} actúa como encargado con rol limitado y queda EXIMIDA de responsabilidad por el uso que EL CLIENTE dé a la plataforma y a los datos. En la máxima medida permitida por la ley, {{proveedor}} no será responsable por daños indirectos, lucro cesante, pérdida de datos imputable al CLIENTE, ni por las decisiones que EL CLIENTE adopte con la plataforma o la información. La plataforma se provee "tal cual" y "según disponibilidad", sin garantía de resultados electorales o de campaña.</p>

<h2>7. Seguridad e infraestructura</h2>
<p>{{producto}} aplica cifrado de grado militar en reposo y cifrado en tránsito (TLS), control de acceso por roles y aislamiento por cliente. La infraestructura se apoya en proveedores de nube de reconocido prestigio (Google, Amazon Web Services —AWS— o Microsoft Azure). La región de datos del CLIENTE es {{regionDatos}}.</p>

<h2>8. Transferencias internacionales</h2>
<p>Cuando proveedores tecnológicos traten datos fuera del país, se aplicarán las garantías adecuadas exigidas por {{ley}} y los estándares internacionales aplicables.</p>

<h2>9. Terminación, supresión y purga de datos (hard delete)</h2>
<p>Al terminar la relación contractual, o cuando EL CLIENTE elimine su cuenta o {{proveedor}} la elimine por terminación del servicio, {{proveedor}} ejecuta la <strong>supresión definitiva (hard delete)</strong> de la base de datos dedicada del CLIENTE y de toda la información asociada (votantes, usuarios, rutas de campo y configuraciones), elimina las cuentas de acceso y programa la expiración de los datos en las copias de seguridad. La eliminación es <strong>irreversible</strong> y, salvo deber legal de conservación, {{proveedor}} no conserva la información del CLIENTE tras la terminación.</p>

<h2>10. Vigencia y jurisdicción</h2>
<p>Este contrato rige mientras EL CLIENTE mantenga una suscripción activa. Para su interpretación y cumplimiento, las partes se someten a la legislación y a los tribunales competentes de {{pais}}.</p>

<h2>11. Aceptación</h2>
<p>Al aceptar, {{representante}}, en representación de {{razonSocial}}, declara tener facultades suficientes y aceptar íntegramente los términos de este contrato{{fechaAceptacion}}.</p>
`.trim();

/** Títulos por tipo de documento. */
export function legalDocTitle(kind: LegalDocKind, countryName: string): string {
  return kind === 'consentimiento'
    ? `Consentimiento y política de tratamiento de datos — ${countryName}`
    : `Contrato de prestación de servicios — ${countryName}`;
}

/** Catálogo semilla: 2 documentos por cada país (10 en total). */
export const SEED_LEGAL_DOCS: readonly SeedLegalDoc[] = LEGAL_COUNTRIES.flatMap((c) => [
  {
    country: c.code,
    kind: 'consentimiento' as LegalDocKind,
    title: legalDocTitle('consentimiento', c.name),
    html: CONSENT_HTML_BASE,
  },
  {
    country: c.code,
    kind: 'contrato' as LegalDocKind,
    title: legalDocTitle('contrato', c.name),
    html: CONTRACT_HTML_BASE,
  },
]);
