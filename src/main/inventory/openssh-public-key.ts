const ARMOR = /-----BEGIN OPENSSH PRIVATE KEY-----([\s\S]+?)-----END OPENSSH PRIVATE KEY-----/;
const MAGIC = Buffer.from('openssh-key-v1\0', 'latin1');
const LENGTH_BYTES = 4;

/** Reads the length-prefixed fields that make up the format. Reading past the end throws. */
class FieldReader {
  private offset: number;

  constructor(
    private readonly bytes: Buffer,
    start: number,
  ) {
    this.offset = start;
  }

  readNumber(): number {
    const value = this.bytes.readUInt32BE(this.offset);
    this.offset += LENGTH_BYTES;
    return value;
  }

  readField(): Buffer {
    const end = this.readNumber() + this.offset;
    if (end > this.bytes.length) throw new RangeError('Field ends after the key');
    const field = this.bytes.subarray(this.offset, end);
    this.offset = end;
    return field;
  }
}

/**
 * The public key inside an OpenSSH private key file, which is readable without the passphrase.
 * Unlocking such a key takes a noticeable part of a second, by design. Null for other formats.
 * See https://github.com/openssh/openssh-portable/blob/master/PROTOCOL.key
 */
export function readOpenSshPublicKey(privateKey: string): { type: string; bytes: Buffer } | null {
  const body = ARMOR.exec(privateKey)?.[1];
  if (body === undefined) return null;
  const file = Buffer.from(body, 'base64');
  if (!file.subarray(0, MAGIC.length).equals(MAGIC)) return null;
  try {
    const reader = new FieldReader(file, MAGIC.length);
    reader.readField(); // cipher
    reader.readField(); // key derivation
    reader.readField(); // its options
    if (reader.readNumber() !== 1) return null;
    const bytes = reader.readField();
    return { type: new FieldReader(bytes, 0).readField().toString('latin1'), bytes };
  } catch {
    // A damaged file: the caller then tries to open the key, which reports what is wrong.
    return null;
  }
}
