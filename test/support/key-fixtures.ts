import ssh2 from 'ssh2';

/** A new key pair without a passphrase. The public part is only the encoded middle, without its name. */
export function createKey(): { privateKey: string; publicKey: string } {
  const { private: privateKey, public: publicLine } = ssh2.utils.generateKeyPairSync('ed25519');
  return { privateKey, publicKey: publicLine.split(' ')[1]?.trim() ?? '' };
}
