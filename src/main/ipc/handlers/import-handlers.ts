import { readTermiusExport } from '../../import/read-export.js';
import type { HandlerDependencies, HandlersFor } from '../handler-types.js';

export function createImportHandlers({ imports, prompts }: HandlerDependencies): HandlersFor<'import'> {
  return {
    'import:open': async () => {
      const directory = await prompts.chooseImportFolder();
      return directory === null ? null : imports.open(await readTermiusExport(directory));
    },
    'import:apply': (selection) => imports.apply(selection),
    'import:cancel': () => {
      imports.clear();
      return null;
    },
  };
}
