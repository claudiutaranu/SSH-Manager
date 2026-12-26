import { RequestError } from './api-client.js';

const MESSAGES: Readonly<Record<string, string>> = {
  WRONG_PASSWORD: 'Parola nu e corectă.',
  WRONG_RECOVERY_KEY: 'Codul de recuperare nu e corect. Verifică fiecare grup.',
  WEAK_PASSWORD: 'Parola trebuie să aibă cel puțin 12 caractere.',
  CORRUPTED: 'Fișierul vault-ului e deteriorat. Restaurează un backup din folderul „backups”.',
  CONFLICT: 'Vault-ul a fost modificat din altă parte. Blochează aplicația și deblocheaz-o din nou.',
  LOCKED: 'Aplicația e blocată.',
  HOST_KEY_CHANGED: 'Cheia serverului s-a schimbat. Nu te conecta până nu afli de ce: poate a fost reinstalat sau cineva se dă drept el.',
  AUTHENTICATION_FAILED: 'Serverul a refuzat userul, parola sau cheia.',
  MISSING_CREDENTIALS: 'Cheia privată sau passphrase-ul nu e valid, ori SSH agent-ul nu e pornit.',
  UNREACHABLE: 'Serverul nu răspunde. Verifică adresa, portul și conexiunea.',
  SESSION_NOT_FOUND: 'Conexiunea s-a închis.',
  CLOSED: 'Conexiunea s-a închis.',
  KEY_IN_USE: 'Cheia e folosită de cel puțin un host.',
  PASSWORD_REQUIRED: 'Scrie parola pentru acest host.',
  HOST_NOT_FOUND: 'Hostul nu mai există.',
  IMPORT_INVALID: 'În folderul ales nu e un hosts.csv valid. Alege folderul „clean”.',
  NOT_A_FILE: 'Poți încărca doar fișiere, nu foldere.',
  TRANSFER_INCOMPLETE: 'Transferul nu e complet. Încearcă din nou.',
};

export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return 'Ceva nu a mers.';
  const known = error instanceof RequestError ? MESSAGES[error.code] : undefined;
  return known ?? `Ceva nu a mers: ${error.message}`;
}
