import { completed, type HandlerDependencies, type HandlersFor } from '../handler-types.js';

export function createSessionHandlers({
  sessions,
  connector,
  copyText,
}: HandlerDependencies): HandlersFor<'session' | 'terminal'> {
  return {
    'session:connect': ({ hostId }) => connector.connect(hostId),
    'session:trust': ({ hostId, fingerprint }) => completed(connector.trust(hostId, fingerprint)),
    'session:close': ({ sessionId }) => {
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
