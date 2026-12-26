# Import from Termius

Termius documents no way to export hosts and keys. These steps use [termius-export](https://github.com/y01and3/termius-export), an independent open source tool that reads the data of your own Termius installation. It is not part of this project and has not been audited by us, so read its code before you give it access to your keys.

The steps are for macOS. In Termius, check that all your hosts are visible, then quit the app. **Do not log out:** Termius clears its local data when you do.

1. Create an encrypted disk, so the passwords are never written in clear text to your drive:

   ```bash
   hdiutil create -size 100m -fs APFS -encryption AES-256 -volname TermiusBackup ~/termius-backup.dmg
   hdiutil attach ~/termius-backup.dmg
   ```

2. Install termius-export as its README explains, and export to that disk:

   ```bash
   python -m termius_export --out /Volumes/TermiusBackup/out
   ```

3. In SSH Manager, open **Settings → Import from Termius** and choose `/Volumes/TermiusBackup/out`. In the folder window, press `⌘⇧G` to type the path.

4. Select what you want in the **Hosts**, **Keys** and **Groups** tabs:

   - Identical copies and hosts you already have start unselected.
   - The keys your hosts need are included automatically, once each, even if Termius has several copies.
   - Hosts without a username need one before they can be imported.

5. Connect to a few servers to test them, then close the disk:

   ```bash
   hdiutil detach /Volumes/TermiusBackup
   ```

Snippets and keys kept in hardware, such as Touch ID keys, cannot be exported. Proxies and port forwarding are not imported.
