import { Square } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

import { formatSize } from '@shared/format.js';
import type { EventMap } from '@shared/ipc-contract.js';
import { addSample, formatDuration, measureRate, type TransferSample } from '@shared/transfer-rate.js';
import { request } from '../api/api-client.js';

type Progress = EventMap['transfer:progress'];
type Transfer = { progress: Progress; samples: TransferSample[] };

const PERCENT = 100;

/** Mounted only while a transfer runs, so it never shows the end of an earlier one. */
export function TransferStatus({ sessionId }: { sessionId: string }): ReactNode {
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const [isStopping, setIsStopping] = useState(false);
  useEffect(
    () =>
      window.desktop.subscribe('transfer:progress', (progress) => {
        if (progress.sessionId !== sessionId) return;
        const sample = { at: Date.now(), transferred: progress.transferred };
        setTransfer((current) => ({ progress, samples: addSample(current?.samples ?? [], sample) }));
      }),
    [sessionId],
  );
  const stop = (
    <button
      type="button"
      disabled={isStopping}
      onClick={() => {
        setIsStopping(true);
        void request('files:stop', { sessionId });
      }}
    >
      <Square size={12} aria-hidden />
      {isStopping ? 'Stopping…' : 'Stop'}
    </button>
  );
  if (!transfer) {
    return (
      <div className="transfer">
        <strong>Preparing…</strong>
        {stop}
      </div>
    );
  }

  const { name, index, count, transferred } = transfer.progress;
  const total = Math.max(transfer.progress.total, 1);
  const rate = measureRate(transfer.samples, total);
  const details = [
    ...(count > 1 ? [`File ${String(index)} of ${String(count)}`] : []),
    `${formatSize(transferred)} of ${formatSize(total)}`,
    ...(rate ? [`${formatSize(rate.bytesPerSecond)}/s`, `${formatDuration(rate.secondsLeft)} left`] : []),
  ];

  return (
    <div className="transfer">
      <strong>{name}</strong>
      {stop}
      <progress aria-label={`Copying ${name}`} value={transferred} max={total} />
      <span>{details.join(' · ')}</span>
      <span>{`${String(Math.floor((transferred / total) * PERCENT))}%`}</span>
    </div>
  );
}
