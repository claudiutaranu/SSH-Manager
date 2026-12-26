import type { Channel, DesktopApi, RequestMap, ResponseMap, Result } from '../../shared/ipc-contract.js';

declare global {
  interface Window {
    desktop: DesktopApi;
  }
}

export class RequestError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'RequestError';
    this.code = code;
  }
}

export function unwrap<Value>(result: Result<Value>): Value {
  if (!result.ok) throw new RequestError(result.code, result.message);
  return result.value;
}

export async function request<C extends Channel>(channel: C, payload: RequestMap[C]): Promise<ResponseMap[C]> {
  return unwrap(await window.desktop.request(channel, payload));
}
