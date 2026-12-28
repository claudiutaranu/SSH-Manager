import { toDirectoryListing } from '../../remote-files/directory-listing.js';
import { listLocalDirectory } from '../../files/local-files.js';
import { readTextFile, saveTextFile } from '../../remote-files/text-files.js';
import { completed, type HandlerDependencies, type HandlersFor } from '../handler-types.js';

export function createFileHandlers({ sessions, transfers, files, prompts }: HandlerDependencies): HandlersFor<'files'> {
  return {
    'files:list': async ({ sessionId, path }) => {
      const sftp = await sessions.files(sessionId);
      const directory = path ?? (await sftp.homeDirectory());
      return toDirectoryListing(directory, await sftp.list(directory));
    },
    'files:list-local': ({ path }) => listLocalDirectory(path),
    'files:send': (upload) => transfers.upload(upload),
    'files:receive': (download) => transfers.receive(download),
    'files:stop': ({ sessionId }) => {
      transfers.stop(sessionId);
      return null;
    },
    'files:read-text': async ({ sessionId, path }) => readTextFile(await sessions.files(sessionId), path),
    'files:save-text': async ({ sessionId, ...file }) => ({
      version: await files.write(sessions.hostIdOf(sessionId), file.path, async () =>
        saveTextFile(await sessions.files(sessionId), file),
      ),
    }),
    'files:upload': async ({ sessionId, directory }) =>
      transfers.upload({ sessionId, directory, localPaths: await prompts.chooseFiles() }),
    'files:download': ({ sessionId, path }) => completed(transfers.download(sessionId, path)),
    'files:create-directory': async ({ sessionId, path }) =>
      completed((await sessions.files(sessionId)).createDirectory(path)),
    'files:rename': async ({ sessionId, from, to }) =>
      files.write(sessions.hostIdOf(sessionId), from, async () =>
        completed((await sessions.files(sessionId)).rename(from, to)),
      ),
    'files:delete': async ({ sessionId, path, type }) => {
      if (!(await prompts.confirmDelete(path, sessions.nameOf(sessionId)))) return null;
      return files.write(sessions.hostIdOf(sessionId), path, async () => {
        const sftp = await sessions.files(sessionId);
        return completed(type === 'directory' ? sftp.deleteEmptyDirectory(path) : sftp.deleteFile(path));
      });
    },
  };
}
