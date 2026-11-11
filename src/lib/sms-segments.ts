/**
 * Conteo de caracteres y de segmentos SMS (puro, usable en cliente y servidor).
 *
 * - GSM-7 (texto básico): 160 chars en 1 SMS; si hay varios, 153 por segmento.
 * - UCS-2 (si hay algún carácter fuera de GSM-7, p. ej. emojis): 70 / 67.
 * - Algunos caracteres GSM-7 "extendidos" (^ { } [ ] ~ \ | €) cuentan como 2.
 *
 * El conteo real de "mensajes" facturados lo confirma Inalambria en la
 * conciliación; esto es la estimación en vivo para el formulario.
 */

const GSM7_BASIC =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞ ÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡" +
  "ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM7_EXTENDED = "^{}\\[~]|€";

export type SmsEncoding = 'GSM-7' | 'UCS-2';

export interface SmsCount {
  /** Longitud "facturable" (GSM-7 cuenta extendidos como 2; UCS-2 cuenta unidades UTF-16). */
  length: number;
  encoding: SmsEncoding;
  /** Capacidad por segmento aplicada (single o concatenado). */
  perSegment: number;
  /** Número de SMS que se enviarán por destinatario. */
  segments: number;
}

/** Cuenta caracteres y segmentos SMS de un texto. */
export function countSms(text: string): SmsCount {
  let isGsm = true;
  let gsmLength = 0;

  for (const ch of text) {
    if (GSM7_EXTENDED.includes(ch)) {
      gsmLength += 2;
    } else if (GSM7_BASIC.includes(ch)) {
      gsmLength += 1;
    } else {
      isGsm = false;
      break;
    }
  }

  if (!isGsm) {
    const units = text.length; // unidades UTF-16 (los emojis fuera del BMP cuentan 2)
    const single = 70;
    const concat = 67;
    const segments = units === 0 ? 0 : units <= single ? 1 : Math.ceil(units / concat);
    return { length: units, encoding: 'UCS-2', perSegment: segments > 1 ? concat : single, segments };
  }

  const single = 160;
  const concat = 153;
  const segments = gsmLength === 0 ? 0 : gsmLength <= single ? 1 : Math.ceil(gsmLength / concat);
  return { length: gsmLength, encoding: 'GSM-7', perSegment: segments > 1 ? concat : single, segments };
}
