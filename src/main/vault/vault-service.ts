import { randomUUID } from 'node:crypto';

import { isPasswordLongEnough, MIN_PASSWORD_LENGTH } from '@shared/password-policy.js';

import { generateRecoveryKey, parseRecoveryKey } from './recovery-key.js';
import type { VaultCrypto } from './vault-crypto.js';
import type { VaultEnvelope } from './vault-envelope.js';
import { VaultError } from './vault-errors.js';
import {
  EMPTY_VAULT_DATA,
  VAULT_FORMAT,
  VAULT_VERSION,
  vaultDataSchema,
  type VaultData,
  type VaultFile,
} from './vault-schema.js';
import type { VaultStore } from './vault-store.js';

export type VaultDependencies = { crypto: VaultCrypto; envelope: VaultEnvelope; store: VaultStore };

type Session = { dataKey: Uint8Array; data: VaultData; file: VaultFile };

type NewCredentials = { vaultId: string; revision: number; password: string; data: VaultData };

function assertStrongEnough(password: string): void {
  if (!isPasswordLongEnough(password)) {
    throw new VaultError('WEAK_PASSWORD', `Master password needs at least ${MIN_PASSWORD_LENGTH} characters`);
  }
}

export class VaultService {
  private readonly crypto: VaultCrypto;
  private readonly envelope: VaultEnvelope;
  private readonly store: VaultStore;
  private session: Session | null = null;
  private pending: Promise<unknown> = Promise.resolve();

  constructor({ crypto, envelope, store }: VaultDependencies) {
    this.crypto = crypto;
    this.envelope = envelope;
    this.store = store;
  }

  get isUnlocked(): boolean {
    return this.session !== null;
  }

  /** Returns the recovery key. It is not stored anywhere, so it can be shown only once. */
  create(password: string): Promise<string> {
    return this.runExclusive(async () => {
      assertStrongEnough(password);
      if (await this.store.exists()) throw new VaultError('ALREADY_EXISTS', 'A vault already exists');
      return this.issueCredentials({ vaultId: randomUUID(), revision: 1, password, data: EMPTY_VAULT_DATA });
    });
  }

  unlock(password: string): Promise<void> {
    return this.runExclusive(async () => {
      const file = await this.store.read();
      const dataKey = this.envelope.openPasswordSlot(password, file);
      if (!dataKey) throw new VaultError('WRONG_PASSWORD', 'Wrong master password');
      this.startSession({ dataKey, file, data: this.envelope.openPayload(file, dataKey) });
    });
  }

  /** For unlocking with a fingerprint. The key opens only the current version of the credentials. */
  exportDataKey(): string {
    return this.crypto.keyToText(this.requireSession().dataKey);
  }

  unlockWithDataKey(text: string): Promise<void> {
    return this.runExclusive(async () => {
      const file = await this.store.read();
      const dataKey = this.crypto.keyFromText(text);
      this.startSession({ dataKey, file, data: this.envelope.openPayload(file, dataKey) });
    });
  }

  /** Opens with the recovery key, then replaces both credentials and returns the new key. */
  recover(recoveryKey: string, newPassword: string): Promise<string> {
    return this.runExclusive(async () => {
      assertStrongEnough(newPassword);
      const secret = parseRecoveryKey(recoveryKey, this.crypto);
      const file = await this.store.read();
      const dataKey = secret === null ? null : this.envelope.openRecoverySlot(secret, file);
      if (!dataKey) throw new VaultError('WRONG_RECOVERY_KEY', 'Wrong or mistyped recovery key');

      const data = this.envelope.openPayload(file, dataKey);
      this.crypto.wipe(dataKey);
      const { vaultId, revision } = file;
      return this.issueCredentials({ vaultId, revision: revision + 1, password: newPassword, data });
    });
  }

  /**
   * Replaces the password, the recovery key and the data key. Changing only the password would
   * let anyone who knew the old one, and has an old copy, keep reading future versions.
   */
  changePassword(currentPassword: string, newPassword: string): Promise<string> {
    return this.runExclusive(async () => {
      assertStrongEnough(newPassword);
      const { file, data } = await this.requireCurrentSession();
      const verifiedKey = this.envelope.openPasswordSlot(currentPassword, file);
      if (!verifiedKey) throw new VaultError('WRONG_PASSWORD', 'Wrong master password');
      this.crypto.wipe(verifiedKey);

      const { vaultId, revision } = file;
      return this.issueCredentials({ vaultId, revision: revision + 1, password: newPassword, data });
    });
  }

  read(): VaultData {
    return this.requireSession().data;
  }

  update(change: (data: VaultData) => VaultData): Promise<VaultData> {
    return this.runExclusive(async () => {
      const { dataKey, file, data } = await this.requireCurrentSession();
      const nextData = vaultDataSchema.parse(change(data));
      const revision = file.revision + 1;
      const payload = this.envelope.sealPayload(nextData, revision, { vaultId: file.vaultId, dataKey });
      const nextFile: VaultFile = { ...file, revision, payload };

      await this.store.write(nextFile);
      this.session = { dataKey, data: nextData, file: nextFile };
      return nextData;
    });
  }

  /** Waits for a write in progress, so the data key is never wiped while in use. */
  lock(): Promise<void> {
    return this.runExclusive(() => {
      this.endSession();
      return Promise.resolve();
    });
  }

  /** The vault is locked afterwards: a backup can have a different password. */
  restoreBackup(name: string): Promise<void> {
    return this.runExclusive(async () => {
      await this.store.restoreBackup(name);
      this.endSession();
    });
  }

  private async issueCredentials({ vaultId, revision, password, data }: NewCredentials): Promise<string> {
    const dataKey = this.crypto.createKey();
    const owner = { vaultId, dataKey };
    const recoveryKey = generateRecoveryKey(this.crypto);
    const secret = parseRecoveryKey(recoveryKey, this.crypto);
    if (secret === null) throw new Error('Generated recovery key failed its own checksum');

    const file: VaultFile = {
      format: VAULT_FORMAT,
      version: VAULT_VERSION,
      vaultId,
      revision,
      passwordSlot: this.envelope.sealPasswordSlot(password, owner),
      recoverySlot: this.envelope.sealRecoverySlot(secret, owner),
      payload: this.envelope.sealPayload(data, revision, owner),
    };
    await this.store.write(file);
    this.startSession({ dataKey, data, file });
    return recoveryKey;
  }

  private requireSession(): Session {
    if (!this.session) throw new VaultError('LOCKED', 'Vault is locked');
    return this.session;
  }

  /** Refuses to overwrite changes made to the file by another copy of the app. */
  private async requireCurrentSession(): Promise<Session> {
    const session = this.requireSession();
    const fileOnDisk = await this.store.read();
    if (fileOnDisk.payload.nonce !== session.file.payload.nonce) {
      throw new VaultError('CONFLICT', 'Vault changed on disk; unlock it again before saving');
    }
    return session;
  }

  private startSession(session: Session): void {
    this.endSession();
    this.session = session;
  }

  private endSession(): void {
    if (this.session) this.crypto.wipe(this.session.dataKey);
    this.session = null;
  }

  private runExclusive<Result>(operation: () => Promise<Result>): Promise<Result> {
    const result = this.pending.then(operation);
    // The queue must keep moving after a failure; the caller still receives the error.
    this.pending = result.catch(() => undefined);
    return result;
  }
}
