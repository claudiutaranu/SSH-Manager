import { act } from '@testing-library/react';

import { RequestError } from '@renderer/api/api-client.js';
import type {
  Channel,
  DesktopApi,
  EventMap,
  EventName,
  RequestMap,
  ResponseMap,
  Result,
} from '@shared/ipc-contract.js';
import { pretend } from '@support/stand-in.js';

type Answers = { [C in Channel]?: (payload: RequestMap[C]) => ResponseMap[C] | Promise<ResponseMap[C]> };
type AnyAnswer = (payload: unknown) => unknown;

export type FakeDesktop = {
  /** What the page asked for on a channel, in order. */
  requestsTo: <C extends Channel>(channel: C) => RequestMap[C][];
  /** Changes what is answered from now on. */
  answer: (answers: Answers) => void;
  emit: <E extends EventName>(event: E, payload: EventMap[E]) => void;
};

/**
 * Takes the place of the main process. An answer that throws a RequestError arrives as a refusal,
 * and a channel without an answer is refused too, so a forgotten one shows up as an error on the page.
 */
export function installDesktop(first: Answers = {}): FakeDesktop {
  const answers = new Map<string, unknown>(Object.entries(first));
  const requests: { channel: Channel; payload: unknown }[] = [];
  const listeners = new Map<string, Set<(payload: unknown) => void>>();

  const ask = async (channel: Channel, payload: unknown): Promise<Result<unknown>> => {
    requests.push({ channel, payload });
    const answer = answers.get(channel);
    if (answer === undefined) return { ok: false, code: 'UNEXPECTED', message: `Nothing answers ${channel}` };
    try {
      return { ok: true, value: await pretend<AnyAnswer>(answer)(payload) };
    } catch (error) {
      if (!(error instanceof RequestError)) throw error;
      return { ok: false, code: error.code, message: error.message };
    }
  };

  window.desktop = pretend<DesktopApi>({
    request: ask,
    subscribe: (event: string, listener: (payload: unknown) => void) => {
      const known = listeners.get(event) ?? new Set();
      listeners.set(event, known.add(listener));
      return () => known.delete(listener);
    },
  });

  return {
    requestsTo: (channel) =>
      requests.filter((request) => request.channel === channel).map(({ payload }) => pretend(payload)),
    answer: (next) => {
      for (const [channel, answer] of Object.entries(next)) answers.set(channel, answer);
    },
    emit: (event, payload) => {
      act(() => {
        for (const listener of listeners.get(event) ?? []) listener(payload);
      });
    },
  };
}
