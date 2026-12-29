# Security

This app stores passwords and private keys, so reports about security come first.

## Report a problem

Please do not open a public issue. Use **Security → Report a vulnerability** in this repository, or write to office@verdon.ro. Never send real passwords, private keys or vault files.

## What the vault protects against

- Someone who copies the vault file or a backup, but does not know the master password.
- Changes made to your data in the file: they are detected when the vault is opened. Damage to the part for the recovery key is noticed only when you use that key.
- A server that pretends to be yours: the connection stops before any password is sent.

## What it does not protect against

- Malware or another person using your computer while the vault is unlocked.
- A weak master password. It must have 12 characters, but the app cannot tell whether it is easy to guess.
- An older copy of the vault being put back in place of the current one.
- Older backups after a password change: they still open with the old password.
- A flaw in the interface itself that lets foreign code run in it. It could not read saved passwords, but it could use the servers while the vault is unlocked, or send a password to an address of its choice, or copy files of this computer to a connected server.
- Passwords left in memory. JavaScript cannot reliably erase them.

## How it works

- **Password:** Argon2id, 256 MB of memory, 3 passes.
- **Data:** XChaCha20-Poly1305 with a random key. The master password and the recovery key each unlock that key.
- **Recovery key:** 160 random bits, shown once and never stored.
- **Touch ID (off by default):** the key to the data is stored encrypted by the macOS Keychain, and the app uses it only until the computer restarts. The app asks for the fingerprint; the Keychain itself does not. So while it is on, malware running under your account has one more way to reach the vault. Turn it off if that matters to you.
- **Files for colleagues:** encrypted the same way as the vault, with a password of their own. Whoever has the file and that password can use everything inside, and you cannot take it back.
- **Changing files on a server:** the whole new content is first brought next to the old file, under a name of its own. Then the server itself copies it into the old file, with one short `sh` command, so the owner and permissions stay. Servers that allow only SFTP cannot do this: there a file is rewritten in place, and a lost connection can leave half of it. The app says so when that happens.
- **Databases, reading:** with two barriers for MySQL, MariaDB and PostgreSQL. The app accepts only commands that read, and every query runs in a read-only transaction, which the server itself enforces. This guards against mistakes. It cannot replace permissions: a stored function installed by an administrator could still act outside the tables. Use an account that has only `SELECT`.
- **Databases, changing:** possible only for a login where you turned on “Allow changes”, and through a separate connection. The main process checks this for every single change, so the interface cannot get around it. Values are always sent apart from the command. Rows are compared with what you saw before they are changed, all changes of one save succeed or fail together, and a change from a query is undone after a minute unless you keep it. One part cannot always be undone: a MySQL trigger can write to a table without transactions, such as MyISAM. The app refuses such changes when your login may see the trigger. If it may not, the app says so after an undo that you asked for, but not when the minute simply runs out. A long value is compared by its length and the part that is shown. After you save or keep something, only a backup of the database can bring the old values back.
  MongoDB has no such transactions, so there the first barrier is the only one: the app sends only `find` and `aggregate`, and refuses `$out` and `$merge`. Use an account with the role `read`.
  The one other thing it tells a server is to stop a long query of its own that nobody waits for any more. It finds that query by a random mark, so it cannot end anyone else's.
- **Database traffic:** travels inside SSH up to your server. If the database is on another computer, the last part, from that server to the database, is not encrypted by this app.
- **Library:** libsodium. The project contains no cryptography of its own.
- **Interface:** sandboxed, without Node.js. It never receives private keys. It gets a saved password only when you ask to see it and confirm in a system dialog, which the interface cannot answer itself.
- **Editor:** the text of a server file you open stays in memory. It is not written to this computer.
- **Local files:** the interface can list the folders of this computer and ask for files to be copied to or from a connected server. It cannot open them directly, or delete, rename or run them, and replacing one needs your confirmation in a system dialog.

The code has had no external security audit.
