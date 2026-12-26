import { z } from 'zod';

import { hostInputSchema, keyInputSchema } from '../../shared/host-input.js';
import type { Channel, RequestMap } from '../../shared/ipc-contract.js';

const MAX_TERMINAL_CELLS = 1000;

const nothing = z.null();
const id = z.strictObject({ id: z.uuid() });
const secret = z.string().min(1).max(1024);
const sessionId = z.uuid();
const path = z.string().min(1).max(4096);
const cells = z.int().min(1).max(MAX_TERMINAL_CELLS);
const terminalDimensions = z.strictObject({ sessionId, columns: cells, rows: cells });

export const requestSchemas: { [C in Channel]: z.ZodType<RequestMap[C]> } = {
  'vault:status': nothing,
  'vault:create': z.strictObject({ password: secret }),
  'vault:unlock': z.strictObject({ password: secret }),
  'vault:recover': z.strictObject({ recoveryKey: secret, password: secret }),
  'vault:change-password': z.strictObject({ currentPassword: secret, newPassword: secret }),
  'vault:lock': nothing,
  'vault:reveal-file': nothing,
  'inventory:read': nothing,
  'inventory:save-host': hostInputSchema,
  'inventory:delete-host': id,
  'inventory:save-key': keyInputSchema,
  'inventory:delete-key': id,
  'inventory:import': nothing,
  'session:connect': z.strictObject({ hostId: z.uuid() }),
  'session:trust': z.strictObject({ hostId: z.uuid(), fingerprint: z.string() }),
  'session:close': z.strictObject({ sessionId }),
  'terminal:open': terminalDimensions,
  'terminal:write': z.strictObject({ sessionId, data: z.string() }),
  'terminal:resize': terminalDimensions,
  'terminal:acknowledge': z.strictObject({ sessionId, bytes: z.int().nonnegative() }),
  'files:list': z.strictObject({ sessionId, path: path.nullable() }),
  'files:upload': z.strictObject({ sessionId, directory: path }),
  'files:download': z.strictObject({ sessionId, path }),
  'files:create-directory': z.strictObject({ sessionId, path }),
  'files:rename': z.strictObject({ sessionId, from: path, to: path }),
  'files:delete': z.strictObject({ sessionId, path, type: z.enum(['directory', 'file', 'link', 'other']) }),
};

export const droppedFilesSchema = z.strictObject({ sessionId, directory: path, localPaths: z.array(path).max(500) });
