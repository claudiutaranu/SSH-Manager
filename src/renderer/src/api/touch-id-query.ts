import { queryOptions } from '@tanstack/react-query';

import { request } from './api-client.js';

/** Asked again every time it is needed: a restart or a new fingerprint changes the answer. */
export const TOUCH_ID_QUERY = queryOptions({
  queryKey: ['touch-id'],
  queryFn: () => request('vault:touch-id-status', null),
  gcTime: 0,
});
