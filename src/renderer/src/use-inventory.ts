import { useMutation, useQuery, useQueryClient, type UseMutationResult } from '@tanstack/react-query';

import type { Channel, Inventory, RequestMap, ResponseMap } from '../../shared/ipc-contract.js';
import { request } from './api-client.js';

const INVENTORY_KEY = ['inventory'];
const EMPTY: Inventory = { hosts: [], keys: [] };

export function useInventory(): Inventory {
  return useQuery({ queryKey: INVENTORY_KEY, queryFn: () => request('inventory:read', null) }).data ?? EMPTY;
}

type InventoryChannel = Exclude<Extract<Channel, `inventory:${string}`>, 'inventory:read'>;

export function useInventoryChange<C extends InventoryChannel>(
  channel: C,
): UseMutationResult<ResponseMap[C], Error, RequestMap[C]> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: RequestMap[C]) => request(channel, payload),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: INVENTORY_KEY }),
  });
}
