import { randomUUID } from 'node:crypto';

import { createGroup, deleteGroup, moveHost, renameGroup } from '../../inventory/groups.js';
import { deleteHost, readSavedPassword, saveHost, toInventory } from '../../inventory/hosts.js';
import { completed, type HandlerDependencies, type HandlersFor, type KeyChannel } from '../handler-types.js';

export function createInventoryHandlers({
  vault,
  prompts,
  catalog,
}: HandlerDependencies): Omit<HandlersFor<'inventory'>, KeyChannel> {
  return {
    'inventory:read': () => toInventory(vault.read(), catalog),
    'inventory:save-host': (input) => completed(vault.update(saveHost(input))),
    'inventory:delete-host': async ({ id }) => {
      const label = vault.read().hosts.find((item) => item.id === id)?.label;
      if (label === undefined || !(await prompts.confirmRemoval(label))) return null;
      return completed(vault.update(deleteHost(id)));
    },
    'inventory:reveal-password': async ({ id }) => {
      const label = vault.read().hosts.find((host) => host.id === id)?.label;
      if (label === undefined || !(await prompts.confirmReveal(label))) return null;
      // Read again after the dialog: the vault may have been locked while it was open.
      const password = readSavedPassword(vault.read(), id);
      return password === null ? null : { password };
    },
    'inventory:create-group': async ({ label }) => {
      const id = randomUUID();
      await vault.update(createGroup({ id, label }));
      return { id };
    },
    'inventory:rename-group': (group) => completed(vault.update(renameGroup(group))),
    'inventory:delete-group': async ({ id }) => {
      const label = vault.read().folders.find((group) => group.id === id)?.label;
      if (label === undefined || !(await prompts.confirmGroupRemoval(label))) return null;
      return completed(vault.update(deleteGroup(id)));
    },
    'inventory:move-host': ({ hostId, groupId }) =>
      completed(vault.update(moveHost(hostId, groupId === '' ? null : groupId))),
  };
}
