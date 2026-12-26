<p align="center">
  <img src="build/icon.png" width="128" alt="">
</p>

<h1 align="center">SSH Manager</h1>

<p align="center">A local SSH and SFTP client with an encrypted vault. No account, no server, no subscription.</p>

![Four servers side by side, with one command sent to all of them](docs/all-terminals.png)

## Why we made it

At Verdon we look after our own servers. Our hosts, passwords and SSH keys had built up over the years in a commercial SSH client, and one day we wanted something simple: to have the same list on a second computer.

That is when we noticed how little of it was in our hands. Syncing needed a subscription. Logging out would have cleared the data stored on the device. We found no documented way to export our hosts and keys. The app itself was good, but the list of keys to our servers should not depend on a plan or an account.

So we built the tool we wanted:

- **Your data stays on your computer**, in one encrypted file that you can copy wherever you like.
- **There is no account.** A master password opens the vault, and a recovery key gets you back in if you forget it.
- **It does the daily work:** terminals, files, groups, and one command on several servers.

We use it ourselves. We are sharing it because others may have the same problem.

## Features

- **Encrypted vault** for hosts, passwords and SSH keys, with automatic backups and automatic lock
- **Terminal** with tabs and several sessions on the same host. A lost connection comes back by itself when the network does
- **Files over SFTP:** your computer on one side, the server on the other. Drag files and whole folders between them, or keep the server's files next to the terminal
- **Editor:** open a file on the server in the editor of VS Code, inside the app, and save it back with `⌘S`
- **All servers at once:** see every open terminal and type on the ones you select at the same time
- **Groups and icons,** with drag and drop between groups
- **SSH keys page** that shows where each key is used, finds identical copies and merges them
- **Server identity checks:** if a server is new or its key has changed, the app stops before sending a password
- **A log of every login** that says in plain words why a server did not let you in
- **SSH agent support,** for agents such as the one in Bitwarden
- **Touch ID** on Macs that have it. The master password is still needed after a restart
- **Sharing with colleagues:** send the hosts you choose in an encrypted file, with or without their passwords and keys
- [**Import from Termius**](docs/import-from-termius.md): select the hosts, keys and groups you want

## Status

This is an early version. It has automated tests, including tests against a real OpenSSH server, but **no external security audit**. Keep a second copy of your keys in a password manager, and read [SECURITY.md](SECURITY.md) to see what the vault protects against and what it does not.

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

You need [Node.js](https://nodejs.org) 22 or newer.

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
npm run dev      # run the app with live reload
npm run check    # formatting, types, lint and tests
npm run format   # fix the formatting
```

The SSH tests start a temporary `sshd` on `127.0.0.1` only, and are skipped if it is not installed.

```
src/
  main/            Electron main process: the only part that sees secrets
    vault/         encryption, the file on disk, backups
    ssh/           connections, server identity, SFTP
    sessions/      open connections and file transfers
    files/         folders of this computer, copying folders, text files
    inventory/     hosts, groups, keys
    import/        reading and choosing from a Termius export
    share/         encrypted files for colleagues
    ipc/           checks and answers every request from the interface
    app/           window, dialogs, automatic lock
  preload/         the only bridge between the two sides
  renderer/        React interface: never receives private keys, or a password you did not ask to see
  shared/          types and rules used by both sides
test/              the same layout as src/main
```

Built with Electron, React, TypeScript, [ssh2](https://github.com/mscdex/ssh2), [xterm.js](https://xtermjs.org), [Monaco](https://github.com/microsoft/monaco-editor) and [libsodium](https://libsodium.org).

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
