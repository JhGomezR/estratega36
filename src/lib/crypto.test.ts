// La llave maestra debe existir ANTES de importar el módulo bajo prueba.
process.env.MESSAGING_ENC_KEY = 'clave-de-prueba-para-tests-unitarios';

import { encryptSecret, decryptSecret } from './crypto';

describe('crypto (AES-256-GCM)', () => {
  it('cifra y descifra ida y vuelta', () => {
    const plain = 'sk_live_ABC123_una_api_key_secreta';
    const cipher = encryptSecret(plain);
    expect(cipher).not.toContain(plain); // no queda en claro
    expect(decryptSecret(cipher)).toBe(plain);
  });

  it('dos cifrados del mismo texto difieren (IV aleatorio)', () => {
    expect(encryptSecret('misma')).not.toBe(encryptSecret('misma'));
  });

  it('falla al descifrar datos manipulados', () => {
    const cipher = encryptSecret('secreto');
    const tampered = cipher.slice(0, -4) + 'AAAA';
    expect(() => decryptSecret(tampered)).toThrow();
  });
});
