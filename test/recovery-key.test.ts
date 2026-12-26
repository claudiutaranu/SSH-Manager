import { describe, expect, it } from 'vitest';

import { generateRecoveryKey, parseRecoveryKey } from '../src/main/vault/recovery-key.js';
import { VaultCrypto } from '../src/main/vault/vault-crypto.js';

describe('recovery key', () => {
  it('has nine groups of four unambiguous characters', async () => {
    const crypto = await VaultCrypto.load();

    const key = generateRecoveryKey(crypto);

    expect(key).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){8}[0-9A-HJKMNP-TV-Z]{4}$/);
  });

  it('reads O as 0 and I or L as 1', async () => {
    const crypto = await VaultCrypto.load();
    const key = generateRecoveryKey(crypto);
    const misread = key.replaceAll('0', 'O').replaceAll('1', 'l');

    expect(parseRecoveryKey(misread, crypto)).toBe(parseRecoveryKey(key, crypto));
    expect(parseRecoveryKey(misread, crypto)).not.toBeNull();
  });

  it('detects a mistyped character', async () => {
    const crypto = await VaultCrypto.load();
    const key = generateRecoveryKey(crypto);
    const typo = `${key.startsWith('A') ? 'B' : 'A'}${key.slice(1)}`;

    expect(parseRecoveryKey(typo, crypto)).toBeNull();
  });
});
