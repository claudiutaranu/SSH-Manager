import { useMutation, useQuery } from '@tanstack/react-query';
import { Fingerprint } from 'lucide-react';
import type { ReactNode } from 'react';

import { request } from '../api/api-client.js';
import { TOUCH_ID_QUERY } from '../api/touch-id-query.js';
import { ErrorMessage } from '../ui/error-message.js';

const ICON_SIZE = 17;

/** Shown only when it would work, so nobody is offered a fingerprint after a restart. */
export function TouchIdButton({ onUnlocked }: { onUnlocked: () => Promise<void> }): ReactNode {
  const status = useQuery(TOUCH_ID_QUERY);
  const unlocking = useMutation({
    mutationFn: () => request('vault:touch-id-unlock', null),
    onSuccess: onUnlocked,
    onError: () => status.refetch(),
  });

  return (
    <>
      {status.data?.isReady === true && (
        <button
          type="button"
          disabled={unlocking.isPending}
          onClick={() => {
            unlocking.mutate();
          }}
        >
          <Fingerprint size={ICON_SIZE} aria-hidden />
          Unlock with Touch ID
        </button>
      )}
      <ErrorMessage error={unlocking.error} />
    </>
  );
}
