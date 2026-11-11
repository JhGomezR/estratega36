import { countSms } from './sms-segments';

describe('countSms', () => {
  it('texto vacío = 0 segmentos', () => {
    expect(countSms('')).toMatchObject({ length: 0, encoding: 'GSM-7', segments: 0 });
  });

  it('texto corto GSM-7 = 1 segmento', () => {
    const r = countSms('Hola votante, te esperamos');
    expect(r.encoding).toBe('GSM-7');
    expect(r.segments).toBe(1);
  });

  it('160 chars GSM-7 = 1 segmento; 161 = 2', () => {
    expect(countSms('a'.repeat(160)).segments).toBe(1);
    expect(countSms('a'.repeat(161)).segments).toBe(2);
    expect(countSms('a'.repeat(161)).perSegment).toBe(153);
  });

  it('caracteres extendidos GSM-7 cuentan como 2', () => {
    // "€" es extendido → 2 unidades; 80 "€" = 160 → aún 1 segmento
    expect(countSms('€'.repeat(80)).length).toBe(160);
    expect(countSms('€'.repeat(80)).segments).toBe(1);
    expect(countSms('€'.repeat(81)).segments).toBe(2);
  });

  it('con emoji pasa a UCS-2 (70/67)', () => {
    const r = countSms('Hola 👋');
    expect(r.encoding).toBe('UCS-2');
    expect(r.perSegment === 70 || r.perSegment === 67).toBe(true);
    expect(r.segments).toBe(1);
  });
});
