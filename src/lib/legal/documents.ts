/**
 * @fileoverview Documentos legales por país (consentimiento + contrato) que el
 * administrador del tenant debe ACEPTAR antes de poder usar la plataforma.
 *
 * Los textos son PLANTILLAS: se parametrizan con la razón social del cliente, su
 * representante legal, el país y la región de datos. Viven en código para poder
 * versionarlos y auditarlos. NO sustituyen asesoría legal: cada país requiere la
 * validación de un abogado local antes de su uso comercial.
 *
 * Decisiones de contenido (pedidas por el dueño del producto):
 *  - Los datos tratados son de MANEJO ESPECIAL (categoría especial / sensibles):
 *    incluyen afiliación u opinión política de los titulares.
 *  - El ÚNICO responsable del tratamiento es el CLIENTE (cada tenant): decide qué
 *    ingresa, cómo lo recolecta y con qué base legal.
 *  - La recolección de datos en el módulo CASEO (casa a casa / campo) es
 *    responsabilidad EXCLUSIVA del cliente, que organiza y dirige a su equipo.
 *  - AXCYS CONSULTORÍA Y SERVICIOS DIGITALES S.A.S. actúa solo como proveedor
 *    tecnológico (encargado con rol limitado) y queda EXIMIDA de responsabilidad
 *    por el uso que el cliente dé a la plataforma y a los datos.
 *  - La infraestructura se apoya en proveedores de nube (Google, AWS o Azure).
 *    No se nombra el motor de base de datos específico.
 */

/** Razón social del operador de la plataforma. */
export const PROVIDER_LEGAL_NAME = 'AXCYS CONSULTORÍA Y SERVICIOS DIGITALES S.A.S.';
/** Nombre comercial del producto. */
export const PRODUCT_NAME = 'Estratega 360';

/** Versión vigente del paquete legal. Súbela al cambiar cualquier texto. */
export const LEGAL_VERSION = 'v1';

export type LegalCountryCode = 'CO' | 'MX' | 'AR' | 'SV' | 'GT';
export type LegalDocKind = 'consentimiento' | 'contrato';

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
    law: 'Ley Estatutaria 1581 de 2012 y el Decreto 1377 de 2013 (Habeas Data)',
    authority: 'Superintendencia de Industria y Comercio (SIC)',
    rights: 'derechos de conocer, actualizar, rectificar y suprimir, y revocar la autorización',
    consentNote:
      'Los datos de naturaleza política son datos sensibles (art. 5), por lo que su tratamiento exige autorización previa, expresa e informada del titular y es facultativo responder.',
  },
  {
    code: 'MX',
    name: 'México',
    law: 'Ley Federal de Protección de Datos Personales en Posesión de los Particulares (vigente desde el 21 de marzo de 2025)',
    authority: 'Secretaría Anticorrupción y Buen Gobierno (órgano "Transparencia para el Pueblo")',
    rights: 'derechos ARCO (Acceso, Rectificación, Cancelación y Oposición) y la revocación del consentimiento',
    consentNote:
      'La ideología y la afiliación política son datos personales sensibles; su tratamiento requiere consentimiento expreso del titular y un aviso de privacidad conforme a la ley.',
  },
  {
    code: 'AR',
    name: 'Argentina',
    law: 'Ley 25.326 de Protección de los Datos Personales',
    authority: 'Agencia de Acceso a la Información Pública (AAIP)',
    rights: 'derechos de acceso, rectificación, actualización y supresión',
    consentNote:
      'Las opiniones políticas son datos sensibles (art. 2); nadie puede ser obligado a proporcionarlos y su tratamiento requiere consentimiento expreso e informado.',
  },
  {
    code: 'SV',
    name: 'El Salvador',
    law: 'Ley para la Protección de Datos Personales (Decreto Legislativo N.º 144 de 2024)',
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

export interface LegalDocument {
  /** Identificador estable, p. ej. "co-consentimiento-v1". */
  id: string;
  country: LegalCountryCode;
  kind: LegalDocKind;
  version: string;
  title: string;
  /** Cuerpo en texto con encabezados "## ". */
  body: string;
}

export interface LegalDocParams {
  /** Nombre visible del tenant. */
  tenantDisplayName: string;
  /** Razón social del cliente (responsable del tratamiento). */
  companyName: string;
  /** Representante legal que acepta en nombre del cliente. */
  representativeName: string;
  country: LegalCountryCode;
  /** Región de datos elegida (región del proveedor de nube). */
  dataRegion?: string;
  /** Fecha de aceptación (se rellena al aceptar; informativa). */
  acceptanceDate?: string;
}

export function legalDocId(country: LegalCountryCode, kind: LegalDocKind, version = LEGAL_VERSION): string {
  return `${country}-${kind}-${version}`.toLowerCase();
}

/** Bloque común: responsabilidad exclusiva del cliente + exención de AXCYS. */
function responsibilityClause(p: LegalDocParams): string {
  return `## Responsabilidad exclusiva del cliente
El CLIENTE (${p.companyName}) es el ÚNICO y EXCLUSIVO responsable del tratamiento de los datos personales que ingresa, administra o recolecta a través de ${PRODUCT_NAME}. Esto incluye, de forma enunciativa y no limitativa:
- decidir qué datos se recogen, con qué finalidad y bajo qué base legal;
- obtener de cada titular la autorización/consentimiento previo, expreso e informado, en especial para los datos de manejo especial (políticos);
- garantizar la veracidad, actualización y licitud de la información;
- organizar y dirigir a su propio equipo de campo. En particular, la recolección de datos mediante el módulo CASEO (trabajo casa a casa / rutas de campo) es responsabilidad EXCLUSIVA del CLIENTE, quien dispone, instruye y supervisa a las personas que realizan dicha labor;
- atender las solicitudes de los titulares y los requerimientos de las autoridades.

## Exención de responsabilidad de ${PROVIDER_LEGAL_NAME}
${PROVIDER_LEGAL_NAME} actúa únicamente como proveedor de la herramienta tecnológica (${PRODUCT_NAME}) y, cuando corresponda, como encargado del tratamiento con un rol estrictamente limitado a operar la plataforma por instrucción del CLIENTE. En consecuencia, ${PROVIDER_LEGAL_NAME} NO es responsable, y queda EXIMIDA de toda responsabilidad, por:
- el uso que el CLIENTE haga de la plataforma y de los datos;
- la forma, los medios y la legalidad con que el CLIENTE recolecta, carga o trata los datos (incluido el trabajo de campo del módulo Caseo);
- la falta de autorización de los titulares o el incumplimiento de la normativa aplicable por parte del CLIENTE;
- las decisiones políticas, electorales o estratégicas que el CLIENTE adopte con base en la información.

El CLIENTE mantendrá indemne a ${PROVIDER_LEGAL_NAME} frente a cualquier reclamación, sanción o perjuicio derivado del incumplimiento de las obligaciones que le corresponden como responsable del tratamiento.`;
}

/** Bloque común: naturaleza de manejo especial de los datos. */
function specialDataClause(c: LegalCountry): string {
  return `## Datos de manejo especial
La información gestionada en ${PRODUCT_NAME} puede incluir datos personales de MANEJO ESPECIAL (categoría especial / sensibles), en particular la afiliación o la opinión política de los titulares. ${c.consentNote} El CLIENTE reconoce esta naturaleza y se obliga a tratar dichos datos con el estándar reforzado de seguridad y consentimiento que exige la normativa.`;
}

/** Bloque común: seguridad e infraestructura (sin nombrar el motor de BD). */
function securityClause(p: LegalDocParams): string {
  const region = p.dataRegion ? ` La región de datos seleccionada para este cliente es "${p.dataRegion}".` : '';
  return `## Seguridad e infraestructura
${PRODUCT_NAME} aplica medidas de seguridad apropiadas: cifrado de grado militar de la información en reposo y cifrado en tránsito (TLS) en todas las etapas, control de acceso por roles y aislamiento de la información de cada cliente. La infraestructura se apoya en proveedores de servicios de nube de reconocido prestigio (Google, Amazon Web Services —AWS— o Microsoft Azure), que cumplen estándares internacionales de seguridad.${region}`;
}

function consentDocument(p: LegalDocParams, c: LegalCountry): LegalDocument {
  const body = `## Objeto
Este documento regula el consentimiento y la política de tratamiento de datos personales de manejo especial aplicable al uso de ${PRODUCT_NAME} por parte de ${p.companyName} ("el CLIENTE") en ${c.name}.

## Marco legal aplicable
El tratamiento de datos personales se rige por ${c.law}. La autoridad de referencia es ${c.authority}.

${specialDataClause(c)}

## Roles
El CLIENTE es el RESPONSABLE del tratamiento. ${PROVIDER_LEGAL_NAME}, operador de ${PRODUCT_NAME}, actúa como ENCARGADO con un rol limitado a la operación técnica de la plataforma siguiendo las instrucciones del CLIENTE.

${responsibilityClause(p)}

## Derechos de los titulares
Los titulares podrán ejercer ante el CLIENTE sus ${c.rights}. El CLIENTE es quien debe habilitar y atender los canales para el ejercicio de estos derechos; ${PRODUCT_NAME} provee herramientas para localizar, exportar y suprimir la información de un titular a solicitud del CLIENTE.

${securityClause(p)}

## Aceptación
Al aceptar, ${p.representativeName}, en representación de ${p.companyName}, declara conocer y aceptar esta política, y asumir la responsabilidad exclusiva por el tratamiento de los datos conforme a la normativa de ${c.name}.`;

  return {
    id: legalDocId(c.code, 'consentimiento'),
    country: c.code,
    kind: 'consentimiento',
    version: LEGAL_VERSION,
    title: `Consentimiento y política de tratamiento de datos — ${c.name}`,
    body,
  };
}

function contractDocument(p: LegalDocParams, c: LegalCountry): LegalDocument {
  const body = `## Partes
Por una parte, ${PROVIDER_LEGAL_NAME} ("EL PROVEEDOR"), operador de la plataforma ${PRODUCT_NAME}; por la otra, ${p.companyName}, representada por ${p.representativeName} ("EL CLIENTE").

## Objeto del contrato
EL PROVEEDOR concede a EL CLIENTE el acceso y uso de ${PRODUCT_NAME} como herramienta de gestión de campañas, en la modalidad de software como servicio (SaaS), según el plan contratado.

## Uso aceptable
EL CLIENTE se obliga a usar la plataforma conforme a la ley de ${c.name} (${c.law}) y a no emplearla para fines ilícitos, fraudulentos o contrarios a los derechos de terceros. EL CLIENTE es el único responsable de las cuentas de sus usuarios y de la actividad realizada bajo ellas.

${specialDataClause(c)}

${responsibilityClause(p)}

${securityClause(p)}

## Limitación de responsabilidad
En la máxima medida permitida por la ley, ${PROVIDER_LEGAL_NAME} no será responsable por daños indirectos, lucro cesante, pérdida de datos imputable al CLIENTE, ni por el uso o las decisiones que EL CLIENTE adopte con la plataforma o la información. La plataforma se provee "tal cual" y "según disponibilidad", sin garantía de resultados electorales o de campaña.

## Vigencia y jurisdicción
Este contrato rige mientras EL CLIENTE mantenga una suscripción activa. Para su interpretación y cumplimiento, las partes se someten a la legislación y a los tribunales competentes de ${c.name}.

## Aceptación
Al aceptar, ${p.representativeName}, en representación de ${p.companyName}, declara tener facultades suficientes y aceptar íntegramente los términos de este contrato${p.acceptanceDate ? ` con fecha ${p.acceptanceDate}` : ''}.`;

  return {
    id: legalDocId(c.code, 'contrato'),
    country: c.code,
    kind: 'contrato',
    version: LEGAL_VERSION,
    title: `Contrato de prestación de servicios — ${c.name}`,
    body,
  };
}

/** Construye los documentos (consentimiento + contrato) para un cliente/país. */
export function buildLegalDocuments(params: LegalDocParams): LegalDocument[] {
  const c = getLegalCountry(params.country);
  return [consentDocument(params, c), contractDocument(params, c)];
}

/** Ids de los documentos requeridos para un país en la versión vigente. */
export function requiredLegalDocIds(country: LegalCountryCode, version = LEGAL_VERSION): string[] {
  return [legalDocId(country, 'consentimiento', version), legalDocId(country, 'contrato', version)];
}
