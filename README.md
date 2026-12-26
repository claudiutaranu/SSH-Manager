# SSH Manager

Client SSH + SFTP local, fără cont și fără server. Electron + TypeScript.

## Instalare

Ai nevoie de Node.js 22 sau mai nou.

```bash
npm ci
npm run dist
```

Pe Mac rezultă în `dist/` câte un `.dmg` pentru Apple Silicon (`arm64`) și Intel (`x64`). Pe Windows rezultă un `.exe` de instalare. Fiecare se construiește pe sistemul lui.

Fără certificat Apple, macOS blochează prima deschidere pe alte calculatoare: System Settings → Privacy & Security → Open Anyway. Ca să dispară, e nevoie de un certificat „Developer ID Application” în Keychain și de notarizare:

```bash
export APPLE_ID=... APPLE_APP_SPECIFIC_PASSWORD=... APPLE_TEAM_ID=...
npm run dist
```

## Dezvoltare

```bash
npm run dev     # pornește aplicația cu reîncărcare
npm run check   # tipuri + lint + teste
```

Testele SSH pornesc un `sshd` temporar, doar pe `127.0.0.1`. Se sar dacă lipsește `/usr/sbin/sshd`.

## Structura

- `src/main/vault/`: criptare, fișierul pe disc, backup.
- `src/main/ssh/`: conexiune, identitatea serverelor, SFTP.
- `src/main/app/`: fereastra, sesiunile, blocarea automată, cererile venite din interfață.
- `src/main/import/`: importul din Termius.
- `src/preload/`: singura legătură dintre interfață și restul aplicației.
- `src/renderer/`: interfața React. Nu primește parolele sau cheile salvate.
- `src/shared/`: contractul dintre cele două părți.

## Restaurare din backup

Închide aplicația. În folderul deschis din Setări → Backup, copiază un fișier din `backups/` peste `main.vault.json`. Se deschide cu parola valabilă la data backup-ului.

## Decizii de securitate

- **Criptare:** Argon2id (256 MB) pentru parolă, XChaCha20-Poly1305 pentru date, prin libsodium.
- **Recovery key:** 160 de biți aleatorii, afișat o singură dată. Fără întrebări de recuperare.
- **Schimbarea parolei** înlocuiește și cheia de date, și recovery key-ul. **Backup-urile vechi se deschid în continuare cu parola veche.** Dacă parola a fost compromisă, șterge-le și schimbă credențialele de pe servere.
- **Server necunoscut sau cheie schimbată:** conexiunea se oprește înainte să fie trimisă vreo parolă.
- **SFTP** nu suprascrie fără cerere explicită și nu oferă ștergere recursivă.
- **Blocare automată** la sleep, la blocarea ecranului și după 15 minute fără activitate. Sesiunile deschise rămân pornite.

## Limite cunoscute

- JavaScript nu poate șterge sigur parolele din memorie. Doar cheia de date e suprascrisă la blocare.
- Un upload întrerupt peste un fișier existent îl poate lăsa incomplet pe server.
- Deblocarea oprește aplicația pentru circa o secundă.
- Fără Touch ID. Se încarcă și se descarcă doar fișiere, nu foldere.
- Fără jump hosts, port forwarding, 2FA la login SSH sau chei hardware deocamdată.
- Codul nu a avut un audit de securitate extern.
