import { useMutation, type UseMutationResult } from '@tanstack/react-query';
import { useRef } from 'react';

type SendOnce<Answer> = Pick<UseMutationResult<Answer>, 'error' | 'isPending'> & { send: () => void };

/** A second click before the first one is answered does nothing, however fast it comes. */
export function useSendOnce<Answer>(ask: () => Promise<Answer>, onDone: (answer: Answer) => void): SendOnce<Answer> {
  const isSending = useRef(false);
  const { error, isPending, mutate } = useMutation({
    mutationFn: ask,
    onSuccess: onDone,
    onSettled: () => {
      isSending.current = false;
    },
  });
  return {
    error,
    isPending,
    send: () => {
      if (isSending.current) return;
      isSending.current = true;
      mutate();
    },
  };
}
