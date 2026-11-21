/**
 * Troceado de documentos para la KB del RAG. Lógica pura y testeable.
 *
 * Un documento largo se divide en fragmentos (~800 caracteres) respetando
 * límites de párrafo y frase, para que cada embedding represente una idea
 * acotada y la recuperación sea más precisa. Cada fragmento se embebe y se
 * guarda como una fila en `wa_kb`.
 */

export const DEFAULT_CHUNK_SIZE = 800;
export const CHUNK_OVERLAP = 100;

/** Normaliza saltos de línea y espacios redundantes. */
function normalize(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Divide `text` en fragmentos de hasta `size` caracteres, cortando en párrafos o
 * frases cuando es posible, con un pequeño solape para no perder contexto en los
 * bordes. Devuelve `[]` para texto vacío.
 */
export function chunkText(text: string, size = DEFAULT_CHUNK_SIZE, overlap = CHUNK_OVERLAP): string[] {
  const clean = normalize(text);
  if (!clean) return [];
  if (clean.length <= size) return [clean];

  // Unidades atómicas: párrafos; si un párrafo excede `size`, se parte por frases.
  const paragraphs = clean.split(/\n{2,}/);
  const units: string[] = [];
  for (const p of paragraphs) {
    if (p.length <= size) {
      units.push(p);
      continue;
    }
    const sentences = p.match(/[^.!?]+[.!?]+|\S[^.!?]*$/g) ?? [p];
    let buf = '';
    for (const s of sentences) {
      if ((buf + s).length > size && buf) {
        units.push(buf.trim());
        buf = '';
      }
      // Una sola frase más larga que `size`: se parte a lo bruto.
      if (s.length > size) {
        for (let i = 0; i < s.length; i += size) units.push(s.slice(i, i + size).trim());
      } else {
        buf += s;
      }
    }
    if (buf.trim()) units.push(buf.trim());
  }

  // Empaquetar unidades en fragmentos ≤ size, con solape entre fragmentos.
  const chunks: string[] = [];
  let current = '';
  for (const u of units) {
    if (current && (current + '\n\n' + u).length > size) {
      chunks.push(current.trim());
      const tail = current.slice(Math.max(0, current.length - overlap));
      current = tail + '\n\n' + u;
    } else {
      current = current ? current + '\n\n' + u : u;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.filter((c) => c.length > 0);
}
