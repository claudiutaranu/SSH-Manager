import { completed, type HandlerDependencies, type HandlersFor } from '../handler-types.js';

export function createSessionHandlers({
  sessions,
  connector,
  transfers,
  databases,
  copyText,
}: HandlerDependencies): HandlersFor<'session' | 'terminal'> {
  return {
    'session:connect': async ({ hostId }) => {
      const result = await connector.connect(hostId);
      // Nobody has to wait for it. If it fails, the server stops on its own a little later.
      if (result.status === 'connected') databases.stopUnfinished(result.sessionId).catch(() => undefined);
      return result;
    },
    'session:trust': ({ hostId, fingerprint }) => completed(connector.trust(hostId, fingerprint)),
    'session:close': async ({ sessionId }) => {
      // Both need the connection to clean up after themselves.
      await Promise.all([transfers.finish(sessionId), databases.close(sessionId)]);
      sessions.close(sessionId);
      return null;
    },
    'session:copy-log': ({ text }) => completed(copyText(text)),
    'terminal:open': ({ sessionId, ...size }) => completed(sessions.openTerminal(sessionId, size)),
    'terminal:write': ({ sessionId, data }) => {
      sessions.write(sessionId, data);
      return null;
    },
    'terminal:resize': ({ sessionId, ...size }) => {
      sessions.resize(sessionId, size);
      return null;
    },
    'terminal:acknowledge': ({ sessionId, bytes }) => {
      sessions.acknowledge(sessionId, bytes);
      return null;
    },
  };
}
