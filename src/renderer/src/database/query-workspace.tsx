import { useMutation } from '@tanstack/react-query';
import { Play } from 'lucide-react';
import { lazy, Suspense, type ReactNode } from 'react';

import { hasCommandKey, isMac } from '../helpers/platform.js';
import { ErrorMessage } from '../ui/error-message.js';
import { ExportButton } from './export-button.js';
import { useQueryText } from './use-query-text.js';

/** Shares the editor of files, which is large and loaded only when needed. */
const QueryEditor = lazy(async () => ({ default: (await import('./query-editor.js')).QueryEditor }));

/** Runs the texts that change data. They give no result, so the last one and its export stay as they are. */
type Changing = {
  accepts: (text: string) => boolean;
  run: (text: string) => void;
  isRunning: boolean;
  /** Why nothing can be run right now, or null when it can. */
  obstacle: string | null;
  /** Shown above the result. */
  notice: ReactNode;
};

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
  /** Without it every text is run as a query. */
  changing?: Changing;
};

const ICON_SIZE = 13;

/** Where a query is written, run and exported, whatever language the database speaks. */
export function QueryWorkspace<Result>(props: QueryWorkspaceProps<Result>): ReactNode {
  const { language, initialText, isActive, onRun, exportFormat, onExport, renderStatus, renderResult, changing } =
    props;
  const text = useQueryText(initialText);
  const running = useMutation({ mutationFn: onRun });
  const obstacle = changing?.obstacle ?? null;
  const isRunning = running.isPending || changing?.isRunning === true;
  const isReady = !isRunning && obstacle === null;
  const run = (): void => {
    const latest = text.readLatest();
    if (latest.trim() === '' || !isReady) return;
    if (changing?.accepts(latest) !== true) {
      running.mutate(latest);
      return;
    }
    // The problem of an older query would look like a problem of this change.
    if (running.isError) running.reset();
    changing.run(latest);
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
        <button
          type="button"
          className="primary"
          disabled={text.isEmpty || !isReady}
          title={obstacle ?? undefined}
          onClick={run}
        >
          <Play size={ICON_SIZE} aria-hidden />
          {isRunning ? 'Running…' : 'Run'}
          <kbd>{isMac ? '⌘↵' : 'Ctrl+↵'}</kbd>
        </button>
        <ExportButton
          format={exportFormat}
          isDisabled={finishedText === null}
          onExport={() => (finishedText === null ? Promise.resolve({ rowCount: null }) : onExport(finishedText))}
        />
        {renderStatus(running.data)}
      </div>
      {changing?.notice}
      <ErrorMessage error={running.error} className="database-message" />
      {running.isSuccess && renderResult(running.data)}
    </div>
  );
}
