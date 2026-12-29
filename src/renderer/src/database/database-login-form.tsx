import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AtSign, Database, Hash, User } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';

import {
  isSameAccount,
  databaseLoginSchema,
  DEFAULT_DATABASE_PORTS,
  type DatabaseEngine,
  type DatabaseLoginInput,
  type DatabaseLoginSummary,
} from '@shared/database.js';
import { request } from '../api/api-client.js';
import { useWhenLocked } from '../helpers/use-when-locked.js';
import { Field } from '../ui/field.js';
import { PasswordField } from '../ui/password-field.js';
import { SelectRow } from '../ui/select-row.js';
import { Switch, type SwitchOption } from '../ui/switch.js';
import { databaseKey, refreshLogins } from './database-queries.js';
import { useUnsavedStore } from './unsaved-changes.js';
import { ConfirmDialog } from '../ui/confirm-dialog.js';
import { ErrorMessage } from '../ui/error-message.js';

type DatabaseLoginFormProps = {
  sessionId: string;
  /** Null for a new one. */
  login: DatabaseLoginSummary | null;
  /** All of this host. */
  logins: readonly DatabaseLoginSummary[];
  /** What a new one most likely is. */
  suggestedEngine: DatabaseEngine;
  /** Null when there is nothing to go back to. */
  onCancel: (() => void) | null;
  /** The id of the login that was saved, or null when it was forgotten. */
  onDone: (loginId: string | null) => void;
};

const ENGINE_OPTIONS: readonly (SwitchOption<DatabaseEngine> & { readerHint: string })[] = [
  { value: 'mysql', label: 'MySQL or MariaDB', readerHint: 'GRANT SELECT' },
  { value: 'postgresql', label: 'PostgreSQL', readerHint: 'GRANT pg_read_all_data' },
  { value: 'mongodb', label: 'MongoDB', readerHint: 'the role "read"' },
];

type DatabaseField = { label: string; hint: string; placeholder: string };
/** MySQL needs none. */
const DATABASE_FIELDS: Partial<Record<DatabaseEngine, DatabaseField>> = {
  postgresql: {
    label: 'Database',
    hint: 'The one to open first. The others this account may open are listed too.',
    placeholder: 'postgres',
  },
  mongodb: {
    label: 'Authentication database',
    hint: 'Where this user was created. Leave the username empty if the server asks for none.',
    placeholder: 'admin',
  },
};

export function DatabaseLoginForm(props: DatabaseLoginFormProps): ReactNode {
  const { sessionId, login, logins, suggestedEngine, onCancel, onDone } = props;
  const queryClient = useQueryClient();
  const {
    register,
    handleSubmit,
    control,
    getValues,
    setValue,
    formState: { errors },
  } = useForm<DatabaseLoginInput>({
    resolver: zodResolver(databaseLoginSchema),
    defaultValues: {
      id: null,
      engine: suggestedEngine,
      hostname: '127.0.0.1',
      port: DEFAULT_DATABASE_PORTS[suggestedEngine],
      username: '',
      database: '',
      allowsChanges: false,
      ...login,
      password: '',
    },
  });
  useWhenLocked(() => {
    setValue('password', '');
  });
  const engine = useWatch({ control, name: 'engine' });
  const databaseField = DATABASE_FIELDS[engine];
  const chooseEngine = (next: DatabaseEngine): void => {
    // A port that was typed by hand stays.
    if (getValues('port') === DEFAULT_DATABASE_PORTS[engine]) setValue('port', DEFAULT_DATABASE_PORTS[next]);
    setValue('engine', next);
    // It means something else for each of them.
    setValue('database', '');
  };
  const saving = useMutation({
    mutationFn: (input: DatabaseLoginInput) => request('database:save-login', { sessionId, ...input }),
    onSuccess: async ({ id }) => {
      await refreshLogins(queryClient);
      void queryClient.resetQueries({ queryKey: databaseKey(id) });
      onDone(id);
    },
  });
  const forgetting = useMutation({
    mutationFn: (loginId: string) => request('database:forget-login', { sessionId, loginId }),
    onSuccess: async ({ isForgotten }, loginId) => {
      if (!isForgotten) return;
      await refreshLogins(queryClient);
      queryClient.removeQueries({ queryKey: databaseKey(loginId) });
      onDone(null);
    },
  });
  const unsaved = useUnsavedStore((state) => state.places);
  const [question, setQuestion] = useState<{ proceed: () => void } | null>(null);
  /** Every tab that is connected to this host uses the same login, and starts again when it changes. */
  const askBeforeLoss = (loginId: string | undefined, proceed: () => void): void => {
    if (unsaved.some((place) => place.loginId === loginId)) setQuestion({ proceed });
    else proceed();
  };
  /** Leaving now would not undo what the app is doing already. */
  const isBusy = saving.isPending || forgetting.isPending;
  const failure = saving.error ?? forgetting.error;

  return (
    <div className="database-login">
      <form
        onSubmit={(event) =>
          void handleSubmit((input) => {
            const replaced = login ?? logins.find((saved) => isSameAccount(saved, input));
            askBeforeLoss(replaced?.id, () => {
              saving.mutate(input);
            });
          })(event)
        }
      >
        <h2>Connect to a database</h2>
        <p>The connection goes through SSH, so the database needs no open port.</p>
        <Switch label="Kind of database" options={ENGINE_OPTIONS} value={engine} onChange={chooseEngine} />
        <div className="row">
          <Field
            label="Address"
            icon={AtSign}
            error={errors.hostname?.message}
            hint="As this server sees it. For Docker, use the port you published on the server."
          >
            <input {...register('hostname')} spellCheck={false} />
          </Field>
          <Field label="Port" icon={Hash} error={errors.port?.message}>
            <input {...register('port', { valueAsNumber: true })} type="number" />
          </Field>
        </div>
        <Field
          label="Username"
          icon={User}
          error={errors.username?.message}
          hint={`Safest is an account that may only read (${ENGINE_OPTIONS.find(({ value }) => value === engine)?.readerHint ?? ''}).`}
        >
          <input {...register('username')} spellCheck={false} autoFocus />
        </Field>
        <PasswordField
          label="Password"
          {...(login && { hint: 'Leave empty to keep the saved one, unless the server changes.' })}
        >
          {(type) => <input {...register('password')} type={type} spellCheck={false} />}
        </PasswordField>
        {databaseField && (
          <Field label={databaseField.label} icon={Database} error={errors.database?.message} hint={databaseField.hint}>
            <input {...register('database')} placeholder={databaseField.placeholder} spellCheck={false} />
          </Field>
        )}
        <Controller
          control={control}
          name="allowsChanges"
          render={({ field }) => (
            <SelectRow
              label="Allow changes"
              note="Without it the server itself refuses them. Leave it off where a mistake would hurt."
              isChecked={field.value}
              onChange={field.onChange}
            />
          )}
        />
        <ErrorMessage error={failure} />
        <div className="actions">
          {login && (
            <button
              type="button"
              className="danger"
              disabled={isBusy}
              onClick={() => {
                askBeforeLoss(login.id, () => {
                  forgetting.mutate(login.id);
                });
              }}
            >
              Forget login
            </button>
          )}
          {onCancel && (
            <button type="button" disabled={isBusy} onClick={onCancel}>
              Cancel
            </button>
          )}
          <button type="submit" className="primary" disabled={isBusy}>
            {saving.isPending ? 'Connecting…' : 'Connect'}
          </button>
        </div>
      </form>
      {question && (
        <ConfirmDialog
          title="Lose unsaved changes?"
          text="There are changes made with this login that are not saved in the database, maybe in another tab. They will be lost."
          action="Lose them and go on"
          onConfirm={() => {
            setQuestion(null);
            question.proceed();
          }}
          onClose={() => {
            setQuestion(null);
          }}
        />
      )}
    </div>
  );
}
