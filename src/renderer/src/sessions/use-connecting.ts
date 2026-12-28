import { useMutation, type UseMutationResult } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import type { ConnectionStep, ConnectResult, HostSummary } from '@shared/ipc-contract.js';
import { request } from '../api/api-client.js';
import type { UntrustedHost } from './host-trust-dialog.js';
import { useSessionStore } from './session-store.js';
import { useConnectionSteps } from './use-connection-steps.js';

/** Without a tab a new one is opened. */
type Connect = { host: HostSummary; tabId: string | null };
type Untrusted = UntrustedHost & Connect;
type MissedFailure = { host: HostSummary; error: Error };
type Connecting = {
  steps: ConnectionStep[];
  connecting: UseMutationResult<ConnectResult, Error, Connect>;
  /** A server with an unknown or changed key, waiting for the user to decide. */
  untrusted: Untrusted | null;
  /** Accepts the key of the server, then connects again. */
  trusting: UseMutationResult<unknown, Error, Untrusted>;
  rejectHost: () => void;
  /** An attempt that failed after another one was started, so its log is gone from the screen. */
  missed: MissedFailure | null;
  forgetMissed: () => void;
};

/** Opens connections, including the question about a server that is not known yet. */
export function useConnecting(): Connecting {
  const [untrusted, setUntrusted] = useState<Untrusted | null>(null);
  const { add: addSession, resume } = useSessionStore();
  const { steps, restart } = useConnectionSteps();
  const [missed, setMissed] = useState<MissedFailure | null>(null);
  const attemptsRef = useRef(0);

  const connecting = useMutation({
    mutationFn: ({ host }: Connect) => request('session:connect', { hostId: host.id }),
    onMutate: ({ host }) => {
      restart(host.id);
      attemptsRef.current += 1;
      return attemptsRef.current;
    },
    onError: (error, { host }, attempt) => {
      if (attempt !== attemptsRef.current) setMissed({ host, error });
    },
    onSuccess: (result, { host, tabId }) => {
      if (result.status === 'connected') {
        const isResumed = tabId !== null && resume(tabId, result.sessionId);
        if (!isResumed) addSession(result.sessionId, host);
      } else setUntrusted({ host, tabId, reason: result.reason, fingerprint: result.fingerprint });
    },
  });
  const trusting = useMutation({
    mutationFn: ({ host, fingerprint }: UntrustedHost & Connect) =>
      request('session:trust', { hostId: host.id, fingerprint }),
    onSuccess: (_result, { host, tabId }) => {
      setUntrusted(null);
      connecting.mutate({ host, tabId });
    },
  });

  return {
    steps,
    connecting,
    untrusted,
    trusting,
    missed,
    forgetMissed: () => {
      setMissed(null);
    },
    rejectHost: () => {
      setUntrusted(null);
    },
  };
}
