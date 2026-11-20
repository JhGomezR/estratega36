import { checkOutboundUrl } from './ssrf';

describe('checkOutboundUrl (anti-SSRF)', () => {
  it('permite URLs públicas http/https', () => {
    expect(checkOutboundUrl('https://api.ejemplo.com/webhook').ok).toBe(true);
    expect(checkOutboundUrl('http://198.51.100.7/path').ok).toBe(true);
  });

  it('bloquea esquemas no-http', () => {
    expect(checkOutboundUrl('file:///etc/passwd').ok).toBe(false);
    expect(checkOutboundUrl('gopher://x').ok).toBe(false);
    expect(checkOutboundUrl('ftp://host/x').ok).toBe(false);
  });

  it('bloquea loopback y localhost', () => {
    expect(checkOutboundUrl('http://127.0.0.1/').ok).toBe(false);
    expect(checkOutboundUrl('http://localhost:3000/').ok).toBe(false);
    expect(checkOutboundUrl('http://[::1]/').ok).toBe(false);
  });

  it('bloquea rangos privados RFC1918 y CGNAT', () => {
    expect(checkOutboundUrl('http://10.0.0.5/').ok).toBe(false);
    expect(checkOutboundUrl('http://172.16.9.9/').ok).toBe(false);
    expect(checkOutboundUrl('http://192.168.1.1/').ok).toBe(false);
    expect(checkOutboundUrl('http://100.64.0.1/').ok).toBe(false);
  });

  it('bloquea el endpoint de metadata de la nube', () => {
    expect(checkOutboundUrl('http://169.254.169.254/latest/meta-data/').ok).toBe(false);
    expect(checkOutboundUrl('http://metadata.google.internal/').ok).toBe(false);
  });

  it('bloquea nombres de servicios internos y dominios .internal/.local', () => {
    expect(checkOutboundUrl('http://postgres:5432/').ok).toBe(false);
    expect(checkOutboundUrl('http://evolution:8080/').ok).toBe(false);
    expect(checkOutboundUrl('http://algo.internal/').ok).toBe(false);
    expect(checkOutboundUrl('http://foo.localhost/').ok).toBe(false);
  });

  it('rechaza URLs mal formadas', () => {
    expect(checkOutboundUrl('no-soy-una-url').ok).toBe(false);
  });
});
