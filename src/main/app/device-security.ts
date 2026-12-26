import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { safeStorage, systemPreferences } from 'electron';

import type { DeviceSecurity } from '../vault/quick-unlock.js';

const run = promisify(execFile);

/** Touch ID and the Keychain. Other systems are not supported yet and report that they are not available. */
export const deviceSecurity: DeviceSecurity = {
  isAvailable: async () =>
    process.platform === 'darwin' &&
    systemPreferences.canPromptTouchID() &&
    (await safeStorage.isAsyncEncryptionAvailable()),
  confirmUser: (reason) => systemPreferences.promptTouchID(reason),
  protect: async (text) => (await safeStorage.encryptStringAsync(text)).toString('base64'),
  reveal: async (protectedText) => (await safeStorage.decryptStringAsync(Buffer.from(protectedText, 'base64'))).result,
  bootSession: async () => (await run('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'])).stdout.trim(),
};
