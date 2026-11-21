import { chunkText } from './kb-chunk';

describe('chunkText', () => {
  it('devuelve [] para texto vacío o solo espacios', () => {
    expect(chunkText('')).toEqual([]);
    expect(chunkText('   \n\n  ')).toEqual([]);
  });

  it('un texto corto queda en un solo fragmento', () => {
    const out = chunkText('Hola, ¿en qué te ayudo?');
    expect(out).toHaveLength(1);
    expect(out[0]).toBe('Hola, ¿en qué te ayudo?');
  });

  it('respeta el tamaño máximo por fragmento', () => {
    const texto = Array.from({ length: 40 }, (_, i) => `Frase número ${i} sobre la campaña.`).join(' ');
    const out = chunkText(texto, 200, 20);
    expect(out.length).toBeGreaterThan(1);
    for (const c of out) expect(c.length).toBeLessThanOrEqual(220); // size + overlap margen
  });

  it('parte una frase única más larga que el tamaño', () => {
    const larga = 'x'.repeat(1000);
    const out = chunkText(larga, 300, 0);
    expect(out.length).toBeGreaterThanOrEqual(4);
    for (const c of out) expect(c.length).toBeLessThanOrEqual(300);
  });

  it('no pierde contenido significativo', () => {
    const texto = 'Primer párrafo con datos.\n\nSegundo párrafo con más datos.\n\nTercero.';
    const out = chunkText(texto, 40, 10);
    const joined = out.join(' ');
    expect(joined).toContain('Primer');
    expect(joined).toContain('Segundo');
    expect(joined).toContain('Tercero');
  });
});
