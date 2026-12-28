import { useEffect, useState, type ReactNode } from 'react';

import { request, RequestError } from '../api/api-client.js';
import { describeError } from '../helpers/error-messages.js';
import { useIsOnline } from '../helpers/use-is-online.js';
import { useSessionStore, type Session } from './session-store.js';

const RETRY_DELAYS_MS = [1000, 3000, 10_000, 30_000, 60_000] as const;
const LONGEST_DELAY_MS = 60_000;
/** Anything else, such as a rejected password, would fail again and could get this computer blocked. */
const TEMPORARY_ERRORS = new Set(['UNREACHABLE', 'LOCKED']);

/** Answers whether to try again later. */
async function reconnect(tabId: string, hostId: string): Promise<boolean> {
  const { resume, giveUp } = useSessionStore.getState();
  const isWaiting = (): boolean =>
    useSessionStore.getState().sessions.some(({ id, status }) => id === tabId && status === 'lost');
  try {
    const result = await request('session:connect', { hostId });
    if (result.status !== 'connected') {
      giveUp(tabId, 'The server identified itself differently. Reconnect to check it.');
      return false;
    }
    // Meanwhile the user may have closed the tab, connected it, or stopped the attempts.
    if (!isWaiting() || !resume(tabId, result.sessionId))
      await request('session:close', { sessionId: result.sessionId });
    return false;
  } catch (error) {
    if (error instanceof RequestError && TEMPORARY_ERRORS.has(error.code)) return true;
    giveUp(tabId, describeError(error));
    return false;
  }
}

/** Tries while it is on the screen, waiting longer after every failure. */
function Reconnecting({ tabId, hostId }: { tabId: string; hostId: string }): ReactNode {
  const [failures, setFailures] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => {
      void reconnect(tabId, hostId).then((canRetry) => {
        if (canRetry) setFailures((count) => count + 1);
      });
    }, RETRY_DELAYS_MS[failures] ?? LONGEST_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [tabId, hostId, failures]);
  return <span className="spinner" aria-hidden />;
}

type ConnectionNoticeProps = { session: Session; isUnlocked: boolean; onReconnect: () => void };

/** Says why a tab is not connected. A connection that was lost comes back without any click. */
export function ConnectionNotice({ session, isUnlocked, onReconnect }: ConnectionNoticeProps): ReactNode {
  const { id, host, title, status, reason } = session;
  const isOnline = useIsOnline();
  const giveUp = useSessionStore((state) => state.giveUp);
  if (status === 'online') return null;

  if (status === 'closed') {
    return (
      <div className="closed-bar" role="status">
        <span>{`The connection to ${title} was closed. ${reason ?? ''}`}</span>
        <button className="primary" type="button" onClick={onReconnect}>
          Reconnect
        </button>
      </div>
    );
  }
  return (
    <div className="closed-bar" role="status">
      {isOnline && isUnlocked && <Reconnecting tabId={id} hostId={host.id} />}
      <span>
        {isOnline
          ? `The connection to ${title} was lost. Reconnecting…`
          : `The connection to ${title} was lost. It comes back when you are online again.`}
      </span>
      <button
        type="button"
        onClick={() => {
          giveUp(id, null);
        }}
      >
        Stop trying
      </button>
    </div>
  );
}
