import type { HandlerDependencies, HandlersFor } from '../handler-types.js';

export function createShareHandlers({ shares }: HandlerDependencies): HandlersFor<'share'> {
  return {
    'share:save': async (selection) => ({ isSaved: await shares.save(selection) }),
    'share:choose': async () => {
      const name = await shares.choose();
      return name === null ? null : { name };
    },
    'share:open': ({ password }) => shares.open(password),
  };
}
