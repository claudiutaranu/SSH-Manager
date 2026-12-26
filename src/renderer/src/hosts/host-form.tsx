import { zodResolver } from '@hookform/resolvers/zod';
import { AtSign, FolderPlus, Folder, Hash, KeyRound, Plus, Tag, User } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useController, useForm, type Control } from 'react-hook-form';

import { DEFAULT_HOST_ICON } from '@shared/host-icons.js';
import { hostInputSchema, type HostInput } from '@shared/host-input.js';
import type { HostSummary, Inventory } from '@shared/ipc-contract.js';
import { describeError } from '../app/error-messages.js';
import { Field } from '../ui/field.js';
import { AuthenticationPicker } from './authentication-picker.js';
import { GroupPrompt } from './group-prompt.js';
import { HostIconPicker } from './host-icon.js';
import { HostPasswordField } from './host-password-field.js';
import { IconButton } from '../ui/icon-button.js';
import { KeyForm } from '../keys/key-form.js';
import { Modal } from '../ui/modal.js';
import { useInventoryChange } from '../app/use-inventory.js';

const DEFAULT_PORT = 22;

type HostFormProps = { host: HostSummary | null; groupId: string; inventory: Inventory; onClose: () => void };
type SelectFieldProps = { control: Control<HostInput>; inventory: Inventory; onAdd: () => void };

function toInput(host: HostSummary | null, groupId: string): HostInput {
  const empty: HostInput = {
    id: null,
    label: '',
    icon: DEFAULT_HOST_ICON,
    hostname: '',
    port: DEFAULT_PORT,
    username: '',
    groupId,
    authentication: 'password',
    password: '',
    keyId: '',
  };
  return { ...empty, ...host };
}

function GroupField({ control, inventory, onAdd }: SelectFieldProps): ReactNode {
  const { field } = useController({ control, name: 'groupId' });
  return (
    <div className="with-button">
      <Field label="Group" icon={Folder}>
        <select {...field}>
          <option value="">No group</option>
          {inventory.groups.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <IconButton icon={FolderPlus} label="New group" onClick={onAdd} />
    </div>
  );
}

function KeyField({ control, inventory, onAdd }: SelectFieldProps): ReactNode {
  const { field, fieldState } = useController({ control, name: 'keyId' });
  return (
    <div className="with-button">
      <Field label="Key" icon={KeyRound} error={fieldState.error?.message}>
        <select {...field}>
          <option value="">{inventory.keys.length === 0 ? 'No keys yet' : 'Choose…'}</option>
          {inventory.keys.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <IconButton icon={Plus} label="Add a key" onClick={onAdd} />
    </div>
  );
}

export function HostForm({ host, groupId, inventory, onClose }: HostFormProps): ReactNode {
  const [prompt, setPrompt] = useState<'group' | 'key' | null>(null);
  const saving = useInventoryChange('inventory:save-host');
  const deleting = useInventoryChange('inventory:delete-host');
  const {
    register,
    handleSubmit,
    control,
    setValue,
    formState: { errors },
  } = useForm<HostInput>({
    resolver: zodResolver(hostInputSchema),
    defaultValues: toInput(host, groupId),
  });
  const icon = useController({ control, name: 'icon' }).field;
  const authentication = useController({ control, name: 'authentication' }).field;
  const failure = saving.error ?? deleting.error;
  const savedHostId = host?.authentication === 'password' ? host.id : null;
  const closePrompt = (): void => {
    setPrompt(null);
  };

  return (
    <Modal title={host ? 'Edit host' : 'New host'} onClose={onClose}>
      <form
        onSubmit={(event) =>
          void handleSubmit((input) => {
            saving.mutate(input, { onSuccess: onClose });
          })(event)
        }
      >
        <Field label="Name" icon={Tag} error={errors.label?.message}>
          <input {...register('label')} autoFocus />
        </Field>
        <HostIconPicker value={icon.value} onChange={icon.onChange} />
        <GroupField
          control={control}
          inventory={inventory}
          onAdd={() => {
            setPrompt('group');
          }}
        />
        <div className="row">
          <Field label="Address (IP or domain)" icon={AtSign} error={errors.hostname?.message}>
            <input {...register('hostname')} spellCheck={false} />
          </Field>
          <Field label="Port" icon={Hash} error={errors.port?.message}>
            <input {...register('port', { valueAsNumber: true })} type="number" />
          </Field>
        </div>
        <Field label="Username" icon={User} error={errors.username?.message}>
          <input {...register('username')} spellCheck={false} />
        </Field>
        <AuthenticationPicker value={authentication.value} onChange={authentication.onChange} />
        {authentication.value === 'password' && <HostPasswordField control={control} savedHostId={savedHostId} />}
        {authentication.value === 'key' && (
          <KeyField
            control={control}
            inventory={inventory}
            onAdd={() => {
              setPrompt('key');
            }}
          />
        )}
        {failure && (
          <p className="error" role="alert">
            {describeError(failure)}
          </p>
        )}
        <div className="actions">
          {host && (
            <button
              className="danger"
              type="button"
              onClick={() => {
                deleting.mutate({ id: host.id }, { onSuccess: onClose });
              }}
            >
              Delete host
            </button>
          )}
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" type="submit" disabled={saving.isPending}>
            Save
          </button>
        </div>
      </form>
      {prompt === 'group' && (
        <GroupPrompt
          group={null}
          onSaved={(id) => {
            setValue('groupId', id);
          }}
          onClose={closePrompt}
        />
      )}
      {prompt === 'key' && (
        <Modal title="Add a key" onClose={closePrompt}>
          <KeyForm
            onSaved={(id) => {
              setValue('keyId', id, { shouldValidate: true });
              closePrompt();
            }}
          />
        </Modal>
      )}
    </Modal>
  );
}
