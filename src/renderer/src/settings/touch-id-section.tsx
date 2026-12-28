import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { request } from '../api/api-client.js';
import { TOUCH_ID_QUERY } from '../api/touch-id-query.js';
import { SelectRow } from '../ui/select-row.js';
import { ErrorMessage } from '../ui/error-message.js';

export function TouchIdSection(): ReactNode {
  const queryClient = useQueryClient();
  const status = useQuery(TOUCH_ID_QUERY);
  const changing = useMutation({
    mutationFn: (isEnabled: boolean) => request(isEnabled ? 'vault:touch-id-enable' : 'vault:touch-id-disable', null),
    onSettled: () => queryClient.invalidateQueries({ queryKey: TOUCH_ID_QUERY.queryKey }),
  });
  const error = changing.error ?? status.error;

  return (
    <section>
      <h3>Touch ID</h3>
      {status.data?.isAvailable === false && <p>This computer has no Touch ID, or no fingerprint is set up on it.</p>}
      {status.data?.isAvailable === true && (
        <SelectRow
          label="Unlock with Touch ID"
          note="You still need the master password after the computer restarts."
          isChecked={status.data.isEnabled}
          isDisabled={changing.isPending}
          onChange={changing.mutate}
        />
      )}
      <ErrorMessage error={error} />
    </section>
  );
}
