import { randomUUID } from 'node:crypto';

import type { KeySummary } from '@shared/ipc-contract.js';

import { deleteKey, mergeKeys, renameKey, saveKey } from '../../inventory/keys.js';
import { completed, type HandlerDependencies, type KeyChannel, type RequestHandlers } from '../handler-types.js';

export function createKeyHandlers({
  vault,
  prompts,
  copyText,
  catalog,
}: HandlerDependencies): Pick<RequestHandlers, KeyChannel> {
  const describeAll = (): KeySummary[] => vault.read().keys.map((key) => catalog.describe(key));
  return {
    'inventory:save-key': async (input) => {
      const id = randomUUID();
      await vault.update(saveKey(id, input));
      return { id };
    },
    'inventory:delete-key': async ({ id }) => {
      const label = vault.read().keys.find((item) => item.id === id)?.label;
      if (label === undefined || !(await prompts.confirmRemoval(label))) return null;
      return completed(vault.update(deleteKey(id)));
    },
    'inventory:rename-key': ({ id, label }) => completed(vault.update(renameKey(id, label))),
    'inventory:copy-public-key': async ({ id }) => {
      const key = describeAll().find((candidate) => candidate.id === id);
      if (key?.publicKey) await copyText(key.publicKey);
      return null;
    },
    'inventory:merge-key': async ({ id }) => {
      const keys = describeAll();
      const kept = keys.find((key) => key.id === id);
      if (!kept?.fingerprint) return null;
      const copyIds = new Set(
        keys.filter((key) => key.id !== id && key.fingerprint === kept.fingerprint).map((key) => key.id),
      );
      if (copyIds.size === 0 || !(await prompts.confirmMerge(kept.label, copyIds.size))) return null;
      return completed(vault.update(mergeKeys(id, copyIds)));
    },
  };
}
