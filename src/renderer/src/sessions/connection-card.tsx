import { Check, CircleX, Copy, Dot, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import type { ConnectionStep, HostSummary } from '@shared/ipc-contract.js';
import { request } from '../api/api-client.js';
import { describeError } from '../helpers/error-messages.js';

type ConnectionCardProps = {
  host: HostSummary;
  steps: ConnectionStep[];
  /** Null while still connecting. */
  error: Error | null;
  onRetry: () => void;
  onEdit: () => void;
  onClose: () => void;
};

const ICONS: Record<ConnectionStep['status'], LucideIcon> = { info: Dot, done: Check, failed: CircleX };
const ICON_SIZE = 15;

function formatTime(at: number): string {
  return new Date(at).toLocaleTimeString('en-GB');
}

function toText(host: HostSummary, steps: ConnectionStep[]): string {
  const title = `${host.label} (${host.username}@${host.hostname}:${String(host.port)})`;
  return [title, ...steps.map(({ at, text }) => `${formatTime(at)}  ${text}`)].join('\n');
}

/** Shows how a login is going and, when it fails, why and at which step. */
export function ConnectionCard({ host, steps, error, onRetry, onEdit, onClose }: ConnectionCardProps): ReactNode {
  const [isCopied, setIsCopied] = useState(false);
  const reason = steps.find(({ status }) => status === 'failed')?.text;
  const lines = steps.filter(({ status }) => status !== 'failed');
  const copy = async (): Promise<void> => {
    await request('session:copy-log', { text: toText(host, steps) });
    setIsCopied(true);
  };

  return (
    <section className={error ? 'connection-card failed' : 'connection-card'} aria-label="Connection log">
      <h2>
        {!error && <span className="spinner" aria-hidden />}
        {error ? `Could not connect to ${host.label}` : `Connecting to ${host.label}`}
      </h2>
      {error && <p role="alert">{reason ?? describeError(error)}</p>}
      <ol>
        {lines.map(({ status, text, at }) => {
          const Icon = ICONS[status];
          return (
            <li key={`${String(at)}-${text}`} className={status}>
              <Icon size={ICON_SIZE} aria-hidden />
              <span>{text}</span>
              <time>{formatTime(at)}</time>
            </li>
          );
        })}
      </ol>
      {error && (
        <div className="actions">
          <button type="button" className="quiet" onClick={() => void copy()}>
            <Copy size={ICON_SIZE} aria-hidden />
            {isCopied ? 'Copied' : 'Copy log'}
          </button>
          <button type="button" onClick={onClose}>
            Close
          </button>
          <button type="button" onClick={onEdit}>
            Edit host
          </button>
          <button type="button" className="primary" onClick={onRetry}>
            Try again
          </button>
        </div>
      )}
    </section>
  );
}
