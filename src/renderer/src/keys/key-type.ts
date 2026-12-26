const TYPE_NAMES: Readonly<Record<string, string>> = { 'ssh-ed25519': 'ED25519', 'ssh-rsa': 'RSA', 'ssh-dss': 'DSA' };

export function describeKeyType(type: string): string {
  if (type === '') return 'Unreadable';
  return TYPE_NAMES[type] ?? (type.startsWith('ecdsa') ? 'ECDSA' : type);
}
