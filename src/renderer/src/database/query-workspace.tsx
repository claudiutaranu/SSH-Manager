import { useMutation } from '@tanstack/react-query';
import { Play } from 'lucide-react';
import { lazy, Suspense, type ReactNode } from 'react';

import { hasCommandKey, isMac } from '../helpers/platform.js';
import { ErrorMessage } from '../ui/error-message.js';
import { ExportButton } from './export-button.js';
import { useQueryText } from './use-query-text.js';

/** Shares the editor of files, which is large and loaded only when needed. */
const QueryEditor = lazy(async () => ({ default: (await import('./query-editor.js')).QueryEditor }));

type QueryWorkspaceProps<Result> = {
  /** As the editor calls it. */
  language: string;
  initialText: string;
  isActive: boolean;
  onRun: (text: string) => Promise<Result>;
  exportFormat: 'CSV' | 'JSON';
  /** Gets the text that gave the result on the screen, not what was typed since. */
  onExport: (text: string) => Promise<{ rowCount: number | null }>;
  /** Next to the buttons. */
  renderStatus: (result: Result | undefined) => ReactNode;
  renderResult: (result: Result) => ReactNode;
};

const ICON_SIZE = 13;

/** Where a query is written, run and exported, whatever language the database speaks. */
export function QueryWorkspace<Result>(props: QueryWorkspaceProps<Result>): ReactNode {
  const { language, initialText, isActive, onRun, exportFormat, onExport, renderStatus, renderResult } = props;
  const text = useQueryText(initialText);
  const running = useMutation({ mutationFn: onRun });
  const canRun = !text.isEmpty && !running.isPending;
  const run = (): void => {
    const latest = text.readLatest();
    if (latest.trim() !== '' && !running.isPending) running.mutate(latest);
  };
  const finishedText = running.isSuccess ? running.variables : null;

  return (
    <div
      className="query-view"
      onKeyDownCapture={(event) => {
        if (event.key !== 'Enter' || !hasCommandKey(event)) return;
        event.preventDefault();
        event.stopPropagation();
        run();
      }}
    >
      <Suspense fallback={<div className="sql-editor" />}>
        <QueryEditor language={language} initialText={initialText} isActive={isActive} onChange={text.change} />
      </Suspense>
      <div className="database-bar">
        <button type="button" className="primary" disabled={!canRun} onClick={run}>
          <Play size={ICON_SIZE} aria-hidden />
          {running.isPending ? 'Running…' : 'Run'}
          <kbd>{isMac ? '⌘↵' : 'Ctrl+↵'}</kbd>
        </button>
        <ExportButton
          format={exportFormat}
          isDisabled={finishedText === null}
          onExport={() => (finishedText === null ? Promise.resolve({ rowCount: null }) : onExport(finishedText))}
        />
        {renderStatus(running.data)}
      </div>
      <ErrorMessage error={running.error} className="database-message" />
      {running.isSuccess && renderResult(running.data)}
    </div>
  );
}
