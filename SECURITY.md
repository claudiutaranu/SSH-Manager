# Security

This app stores passwords and private keys, so reports about security come first.

## Report a problem

Please do not open a public issue. Use **Security → Report a vulnerability** in this repository, or write to office@verdon.ro. Never send real passwords, private keys or vault files.

## What the vault protects against

- Someone who copies the vault file or a backup, but does not know the master password.
- Changes made to the file: they are detected when the vault is opened.
- A server that pretends to be yours: the connection stops before any password is sent.

## What it does not protect against

- Malware or another person using your computer while the vault is unlocked.
- A weak master password. It must have 12 characters, but the app cannot tell whether it is easy to guess.
- An older copy of the vault being put back in place of the current one.
- Older backups after a password change: they still open with the old password.
- A flaw in the interface itself that lets foreign code run in it. It could not read saved passwords, but it could use the servers while the vault is unlocked, or send a password to an address of its choice.
- Passwords left in memory. JavaScript cannot reliably erase them.

## How it works

- **Password:** Argon2id, 256 MB of memory, 3 passes.
- **Data:** XChaCha20-Poly1305 with a random key. The master password and the recovery key each unlock that key.
- **Recovery key:** 160 random bits, shown once and never stored.
- **Touch ID (off by default):** the key to the data is stored encrypted by the macOS Keychain, and works only until the computer restarts. The app asks for the fingerprint; the Keychain itself does not. So while it is on, malware running under your account has one more way to reach the vault. Turn it off if that matters to you.
- **Files for colleagues:** encrypted the same way as the vault, with a password of their own. Whoever has the file and that password can use everything inside, and you cannot take it back.
- **Library:** libsodium. The project contains no cryptography of its own.
- **Interface:** sandboxed, without Node.js. It never receives private keys. It gets a saved password only when you ask to see it and confirm in a system dialog, which the interface cannot answer itself.
- **Editor:** the text of a server file you open stays in memory. It is not written to this computer.
- **Local files:** the interface can list the folders of this computer and ask for files to be copied to or from a connected server. It cannot read their contents, or delete, rename or run them, and replacing one needs your confirmation in a system dialog.

The code has had no external security audit.
