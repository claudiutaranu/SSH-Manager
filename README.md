<p align="center">
  <img src="build/icon.png" width="128" alt="">
</p>

<h1 align="center">SSH Manager</h1>

<p align="center">
  <strong>The Swiss knife for your servers.</strong><br>
  Terminals, files, an editor and databases in one window. No account, no cloud, no subscription.
</p>

<p align="center">
  <a href="https://github.com/claudiutaranu/SSH-Manager/releases">Download</a> ·
  <a href="#what-is-inside">What is inside</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="#develop">Develop</a>
</p>

<p align="center">
  <img src="docs/demo.gif" width="1040" alt="One command typed on four servers, a folder copied to a server, a file edited there, and a database shown as a diagram, queried and protected from changes">
</p>

## Why it exists

Looking after a server usually takes a drawer full of tools. A terminal to log in. Another app to copy files. An editor that opens them. A database client, and a tunnel for it. Each has its own list of servers, its own passwords and, more and more often, its own account and monthly plan.

A developer should have all of that at hand, like a Swiss knife: **one window, one list of servers, one password.**

| The usual way                                                          | Here                                                                                                                         |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Four apps, each with its own list of servers                           | Click a server once. Its terminal, files, editor and databases are tabs next to each other                                   |
| Your servers and keys belong to an account, a plan and someone's cloud | They are in one encrypted file on your computer. Copy it, back it up, take it with you                                       |
| The same command, typed again on every server                          | Type it once, on all the servers you tick                                                                                    |
| A tunnel or an open port before you can look at a database             | The connection you already have is enough                                                                                    |
| An unknown database, and nobody left to explain it                     | A diagram of its tables, also when nobody declared the relations                                                             |
| A `DELETE` in the wrong window                                         | Databases are read only until you allow changes for one of them, and even then a query is undone unless you keep it          |
| An upload that breaks off, and half a config file on a live site       | The whole new file arrives first, and only then takes the place of the old one. If anything is left unfinished, you are told |

## What is inside

### Terminal

- Tabs, several sessions on the same server, and every open terminal side by side
- **One command on many servers:** each key goes to the ones you tick
- A lost connection comes back by itself when the network does
- When a login fails, a log says at which step, in plain words

### Files and editor

![The files of this computer next to those of a server](docs/files.png)

- Your computer on one side, the server on the other. Drag files and whole folders between them
- Before a file is replaced, you see the size and date of both, with a warning when the one that is there is newer
- **The editor of VS Code** for files on the server. Save with `⌘S` or `Ctrl+S`. If a colleague saved in the meantime, nothing is overwritten without asking

### Databases

![A MySQL database as a diagram, with the relations of one table highlighted](docs/diagram.png)

- **MySQL, MariaDB, PostgreSQL and MongoDB,** also several on one server
- Browse rows or documents, sort, filter, and see columns and indexes
- **A diagram of the whole database.** Click a table and lights run along its relations. MongoDB and tables without foreign keys get relations guessed from the names, drawn with a dashed line
- SQL queries and MongoDB pipelines, with export to CSV or JSON
- **Read only until you say otherwise.** Every login starts read only, and the server itself refuses changes. To allow them, open “Change login” and turn on “Allow changes”. It counts for that one login, and “Changes allowed on” with the name of the server stays on the screen as a reminder. An administrator's account can still do things from inside a query, such as calling a function that ends other connections, so an account that may only read is the safest
- **Careful changes, where you allowed them:** edit cells, add and delete rows, and look at the exact SQL before anything is saved. An `UPDATE` from a query shows how many rows it changed, and is undone unless you press “Keep” within a minute. If someone else changed the same row or document, nothing is overwritten
- `DROP`, `ALTER` and `TRUNCATE` stay refused, because no database can be asked to undo all of them

### Keys, passwords and people

![The first start: a master password for the vault](docs/create-vault.png)

- **An encrypted vault** with a master password, a recovery key, automatic backups and automatic lock. Touch ID on Macs that have it
- **Server identity checks:** if a server is new or its key has changed, the app stops before sending a password
- A page for SSH keys that shows where each one is used, and merges identical copies
- SSH agent support, for agents such as the one in Bitwarden
- **Sharing with colleagues:** the servers you choose, in an encrypted file, with or without their passwords
- Groups, icons, and [import from Termius](docs/import-from-termius.md)

## Status

This is an early version. It has about 1,200 automated tests, many of them against real SSH servers and databases, but **no external security audit**. Keep a second copy of your keys in a password manager, and read [SECURITY.md](SECURITY.md) to see what the vault protects against and what it does not.

It is used on macOS. There are also Windows and Linux installers, but nobody has used those daily yet.

**Not available yet:** jump hosts, port forwarding, two-factor login prompts, hardware keys, and sync between computers.

## Install

Download the file for your computer from the [Releases page](https://github.com/claudiutaranu/SSH-Manager/releases):

| System                               | File                    |
| ------------------------------------ | ----------------------- |
| Mac with Apple Silicon (M1 or newer) | `mac-arm64.dmg`         |
| Mac with Intel                       | `mac-x64.dmg`           |
| Windows                              | `win-x64.exe`           |
| Linux                                | `linux-x86_64.AppImage` |

`SHA256SUMS.txt` lets you check that a download is complete.

The installers may not be signed yet, so your system can warn you the first time:

- **Mac:** open the app once, then go to **System Settings → Privacy & Security** and choose **Open Anyway**.
- **Windows:** in the SmartScreen window, choose **More info → Run anyway**.
- **Linux:** make the file executable with `chmod +x`, then open it.

<details>
<summary>Build it yourself</summary>

You need [Node.js](https://nodejs.org) 22.24 or newer.

```bash
git clone https://github.com/claudiutaranu/SSH-Manager.git
cd SSH-Manager
npm ci
npm run dist
```

The installer appears in `dist/`.

</details>

On first start, choose a master password and save the recovery key. **It is shown only once. If you lose both, nobody can open the vault.**

<details>
<summary>Sign and notarize for other Macs</summary>

A “Developer ID Application” certificate in your Keychain is used automatically. To avoid the macOS warning on other computers, also notarize the app:

```bash
xcrun notarytool store-credentials my-profile --team-id YOUR_TEAM_ID
APPLE_KEYCHAIN_PROFILE=my-profile npm run dist
```

</details>

## Restore a backup

1. Close the app.
2. Open the folder shown in **Settings → Backup**.
3. Copy a file from `backups/` over `main.vault.json`.

The backup opens with the master password that was valid when it was made.

## Develop

```bash
npm run dev         # run the app with live reload
npm run check       # formatting, types, lint and all tests
npm run test:unit   # only the fast tests, without any server
npm run test:e2e    # builds the app, then opens it and uses it like a person
npm run format      # fix the formatting
```

The SSH tests start a temporary `sshd` on `127.0.0.1` only, and are skipped if it is not installed. The database tests do the same with MySQL, PostgreSQL and MongoDB when you say where they are: `TEST_MYSQLD=/usr/sbin/mysqld TEST_POSTGRES=/usr/lib/postgresql/16/bin TEST_MONGOD=/usr/bin/mongod npm test`.

```
src/
  main/            Electron main process: the only part that sees secrets
    vault/         encryption, the file on disk, backups
    ssh/           connections, server identity, SFTP
    sessions/      open connections
    files/         files of this computer
    remote-files/  copying, comparing and saving files on servers without leaving half of one unnoticed
    inventory/     hosts, groups, keys
    import/        reading and choosing from a Termius export
    share/         encrypted files for colleagues
    database/      reading and changing MySQL, MariaDB, PostgreSQL and MongoDB through SSH
    ipc/           checks and answers every request from the interface
    app/           window, dialogs, automatic lock
  preload/         the only bridge between the two sides
  renderer/        React interface: never receives private keys, or a password you did not ask to see
    app/           the window: lock screen or workspace, keyboard shortcuts
    api/           asks the main process, the only way to it
    helpers/       small things that every screen uses, such as the texts of errors
    ui/            the parts that screens are built from, such as fields, switches and dialogs
    …              one folder for every area: hosts, sessions, files, editor, database, keys
  shared/          types and rules used by both sides
test/
  unit/            single rules and parts, without any server, and the rules of this structure
  integration/     real SSH servers and databases
  interface/       screens, with a stand-in for the main process
  e2e/             the whole app, used like a person does
  support/         what the tests share
```

Built with Electron, React, TypeScript, [ssh2](https://github.com/mscdex/ssh2), [mysql2](https://github.com/sidorares/node-mysql2), [node-postgres](https://github.com/brianc/node-postgres), [the MongoDB driver](https://github.com/mongodb/node-mongodb-native), [xterm.js](https://xtermjs.org), [Monaco](https://github.com/microsoft/monaco-editor), [React Flow](https://reactflow.dev) and [libsodium](https://libsodium.org).

## Release a new version

```bash
npm version patch        # raises the version, commits it and makes the tag
git push --follow-tags   # GitHub builds the installers and publishes them
```

To sign and notarize the Mac app there too, add these repository secrets: `MAC_CERTIFICATE` (the “Developer ID Application” certificate as a base64 `.p12`), `MAC_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`.

## Contribute

Bug reports and pull requests are welcome. Run `npm run check` before you open one. Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) for the code. The Verdon name, owl and app icon are not included: see [TRADEMARKS.md](TRADEMARKS.md).

Termius is a trademark of its owner. This project is independent and not affiliated with it.

Made by [Verdon](https://verdon.ro).
