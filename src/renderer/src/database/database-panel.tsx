import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

import { databaseEngineSchema, type DatabaseLoginSummary } from '@shared/database.js';
import { DatabaseBrowser } from './database-browser.js';
import { DatabaseLoginForm } from './database-login-form.js';
import { loginsQuery, type DatabaseSource } from './database-queries.js';
import { DatabaseSwitcher } from './database-switcher.js';
import { FailedToLoad } from '../ui/failed-to-load.js';

type DatabasePanelProps = {
  source: Omit<DatabaseSource, 'loginId'>;
  serverName: string;
  isVisible: boolean;
  isActive: boolean;
};
/** Without a login it is for a new one. */
type OpenForm = { login: DatabaseLoginSummary | null };

export function DatabasePanel({ source, serverName, isVisible, isActive }: DatabasePanelProps): ReactNode {
  const [form, setForm] = useState<OpenForm | null>(null);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [visitedIds, setVisitedIds] = useState<readonly string[]>([]);
  const [wasShown, setWasShown] = useState(isVisible);
  // Nothing is asked from the database before this view is opened once.
  if (isVisible && !wasShown) setWasShown(true);
  const { data: logins, error, refetch } = useQuery({ ...loginsQuery(source), enabled: wasShown });
  const current = logins?.find(({ id }) => id === chosenId) ?? logins?.[0];
  if (current && !visitedIds.includes(current.id)) setVisitedIds([...visitedIds, current.id]);
  const openForm = form ?? (logins?.length === 0 ? { login: null } : null);
  const closeForm = (): void => {
    setForm(null);
  };

  return (
    <div className="database-panel" hidden={!isVisible}>
      {/* A tab that is not connected any more still shows what it knew. */}
      {error && !logins && <FailedToLoad error={error} onRetry={() => void refetch()} />}
      {logins && openForm && (
        <DatabaseLoginForm
          sessionId={source.sessionId}
          login={openForm.login}
          logins={logins}
          suggestedEngine={
            databaseEngineSchema.options.find((engine) => logins.every((login) => login.engine !== engine)) ?? 'mysql'
          }
          onCancel={logins.length > 0 ? closeForm : null}
          onDone={(loginId) => {
            setChosenId(loginId);
            closeForm();
          }}
        />
      )}
      {/* Those that were looked at stay mounted, so their tabs and results are there on the way back. */}
      {logins
        ?.filter(({ id }) => visitedIds.includes(id))
        .map((login) => {
          const isShown = login.id === current?.id && openForm === null;
          return (
            // Tables of another server have no place here, so a changed login starts from the beginning.
            <div key={JSON.stringify(login)} className="database-holder" hidden={!isShown}>
              <DatabaseBrowser
                source={{ ...source, loginId: login.id }}
                switcher={
                  <DatabaseSwitcher
                    logins={logins}
                    currentId={login.id}
                    onChoose={setChosenId}
                    onAdd={() => {
                      setForm({ login: null });
                    }}
                  />
                }
                login={login}
                serverName={serverName}
                isActive={isActive && isVisible && isShown}
                onEditLogin={() => {
                  setForm({ login });
                }}
              />
            </div>
          );
        })}
    </div>
  );
}
