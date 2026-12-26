import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron';
import type { z } from 'zod';

import { CHANNELS, DROPPED_FILES_CHANNEL, type Channel, type Result } from '@shared/ipc-contract.js';
import { SshError } from '../ssh/ssh-errors.js';
import { VaultError } from '../vault/vault-errors.js';
import type { VaultService } from '../vault/vault-service.js';
import { AppError } from '../app/app-error.js';
import type { FileTransfers } from '../sessions/file-transfers.js';
import type { RequestHandlers } from './handler-types.js';
import { droppedFilesSchema, requestSchemas } from './request-schemas.js';

type RouterOptions = {
  page: WebContents;
  vault: VaultService;
  handlers: RequestHandlers;
  transfers: FileTransfers;
};

type Route<Payload, Value> = {
  channel: string;
  schema: z.ZodType<Payload>;
  isAllowedWhileLocked: boolean;
  handle: (payload: Payload) => Promise<Value> | Value;
};

/** Output keeps arriving while the app is locked, so these two must keep working. */
const TERMINAL_HOUSEKEEPING = new Set<string>(['terminal:acknowledge', 'terminal:resize']);

function toFailure(error: unknown): { ok: false; code: string; message: string } {
  if (error instanceof VaultError || error instanceof SshError || error instanceof AppError) {
    return { ok: false, code: error.code, message: error.message };
  }
  return { ok: false, code: 'UNEXPECTED', message: error instanceof Error ? error.message : 'Unknown error' };
}

export function registerIpcRoutes({ page, vault, handlers, transfers }: RouterOptions): void {
  const isFromOurPage = (event: IpcMainInvokeEvent): boolean =>
    event.sender === page && event.senderFrame === page.mainFrame;

  const register = <Payload, Value>({ channel, schema, isAllowedWhileLocked, handle }: Route<Payload, Value>): void => {
    ipcMain.handle(channel, async (event, rawPayload: unknown): Promise<Result<Value>> => {
      if (!isFromOurPage(event)) return { ok: false, code: 'UNEXPECTED', message: 'Request from an unknown page' };
      const payload = schema.safeParse(rawPayload);
      // The Zod error is left out on purpose: it can quote passwords.
      if (!payload.success) return { ok: false, code: 'INVALID_REQUEST', message: `Invalid request on ${channel}` };
      try {
        if (!isAllowedWhileLocked && !vault.isUnlocked) throw new VaultError('LOCKED', 'Vault is locked');
        return { ok: true, value: await handle(payload.data) };
      } catch (error) {
        return toFailure(error);
      }
    });
  };

  // C ties each schema to its own handler; a plain Channel would mix them up.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  const registerChannel = <C extends Channel>(channel: C): void => {
    register({
      channel,
      schema: requestSchemas[channel],
      isAllowedWhileLocked: channel.startsWith('vault:') || TERMINAL_HOUSEKEEPING.has(channel),
      handle: handlers[channel],
    });
  };

  for (const channel of CHANNELS) registerChannel(channel);
  register({
    channel: DROPPED_FILES_CHANNEL,
    schema: droppedFilesSchema,
    isAllowedWhileLocked: false,
    handle: async (upload) => {
      await transfers.upload(upload);
      return null;
    },
  });
}
