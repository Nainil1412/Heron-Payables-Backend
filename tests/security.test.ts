import { describe, it, expect } from 'vitest';
import {
  passwordHash,
  passwordVerify,
  encrypt,
  decrypt,
  cursorEncode,
  cursorDecode,
  publicAddress,
  hash,
  sign,
  token,
  pinnedLookup,
  webhookTarget,
} from '../src/security/cryptography.js';
describe('credential security', () => {
  it('salts every password', () => expect(passwordHash('same')).not.toBe(passwordHash('same')));
  it('verifies correct password only', () => {
    const h = passwordHash('strong password');
    expect(passwordVerify('strong password', h)).toBe(true);
    expect(passwordVerify('wrong', h)).toBe(false);
  });
  it('rejects malformed hashes', () => expect(passwordVerify('x', 'invalid')).toBe(false));
  it('generates 256-bit random tokens', () => {
    expect(token()).toMatch(/^[a-f0-9]{64}$/);
    expect(token()).not.toBe(token());
  });
  it('hashes tokens before storage', () => expect(hash('secret')).toHaveLength(64));
});
describe('bank encryption', () => {
  it('round trips IBAN without exposing plaintext', () => {
    const v = 'GB82WEST12345698765432',
      e = encrypt(v);
    expect(e).not.toContain(v);
    expect(decrypt(e)).toBe(v);
  });
  it('randomises each encryption', () => expect(encrypt('same')).not.toBe(encrypt('same')));
  it('detects tampering', () => {
    const e = encrypt('bank');
    const parts = e.split(':');
    parts[1] = (parts[1]![0] === 'a' ? 'b' : 'a') + parts[1]!.slice(1);
    expect(() => decrypt(parts.join(':'))).toThrow();
  });
});
describe('cursor integrity', () => {
  it('roundtrips cursor', () =>
    expect(cursorDecode(cursorEncode({ id: 12, org: 1 }))).toEqual({ id: 12, org: 1 }));
  it('rejects tampering', () =>
    expect(() => cursorDecode(cursorEncode({ id: 1 }).replace(/^./, 'x'))).toThrow());
  it.each(['bad', 'a.b', 'a.' + '0'.repeat(64)])('rejects malformed %s', (v) =>
    expect(() => cursorDecode(v)).toThrow(),
  );
});
describe('SSRF boundaries', () => {
  it.each([
    '127.0.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    'fe80::1',
    'fc00::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    'not-an-ip',
  ])('blocks private or reserved %s', (ip) => expect(publicAddress(ip)).toBe(false));
  it.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'])('allows global %s', (ip) =>
    expect(publicAddress(ip)).toBe(true),
  );
  it.each([
    'http://example.com',
    'file:///etc/passwd',
    'https://user:pass@example.com',
    'https://example.com:8443',
  ])('rejects unsafe URL %s', async (u) => await expect(webhookTarget(u)).rejects.toThrow());
  it('blocks metadata destination', async () =>
    await expect(webhookTarget('https://169.254.169.254')).rejects.toThrow());
});
describe('webhook signature', () => {
  it('binds timestamp and payload to the secret', () => {
    expect(sign('123.body', 'secret')).toHaveLength(64);
    expect(sign('123.body', 'secret')).not.toBe(sign('124.body', 'secret'));
    expect(sign('123.body', 'secret')).not.toBe(sign('123.body', 'other'));
  });
});

describe('pinned DNS lookup', () => {
  it('supports Node autoSelectFamily lookup results', () => {
    let result: any;
    pinnedLookup({ address: '8.8.8.8', family: 4 })(
      'example.com',
      { all: true },
      (_e: any, v: any) => {
        result = v;
      },
    );
    expect(result).toEqual([{ address: '8.8.8.8', family: 4 }]);
  });
  it('supports a single address callback', () => {
    let result: any;
    pinnedLookup({ address: '8.8.8.8', family: 4 })(
      'example.com',
      {},
      (_e: any, address: any, family: any) => {
        result = { address, family };
      },
    );
    expect(result).toEqual({ address: '8.8.8.8', family: 4 });
  });
});
