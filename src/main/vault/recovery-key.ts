import type { VaultCrypto } from './vault-crypto.js';

/** Crockford base32: no I, L, O or U, so a printed key cannot be misread. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const SECRET_LENGTH = 32;
const CHECKSUM_LENGTH = 4;
const GROUP_PATTERN = /.{4}/g;
const VALID_PATTERN = new RegExp(`^[${ALPHABET}]{${SECRET_LENGTH + CHECKSUM_LENGTH}}$`);

/** 256 is a multiple of 32, so taking the remainder does not favour any character. */
function toAlphabet(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => ALPHABET.charAt(byte % ALPHABET.length)).join('');
}

function checksum(secret: string, crypto: VaultCrypto): string {
  return toAlphabet(crypto.hash(`recovery-checksum|${secret}`, 32).slice(0, CHECKSUM_LENGTH));
}

/** 32 random characters of 5 bits each: 160 bits of entropy. */
export function generateRecoveryKey(crypto: VaultCrypto): string {
  const secret = toAlphabet(crypto.randomBytes(SECRET_LENGTH));
  return (`${secret}${checksum(secret, crypto)}`.match(GROUP_PATTERN) ?? []).join('-');
}

/** Returns the secret part, or null when the key was mistyped. */
export function parseRecoveryKey(input: string, crypto: VaultCrypto): string | null {
  const normalized = input
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
  if (!VALID_PATTERN.test(normalized)) return null;

  const secret = normalized.slice(0, SECRET_LENGTH);
  return normalized.slice(SECRET_LENGTH) === checksum(secret, crypto) ? secret : null;
}
