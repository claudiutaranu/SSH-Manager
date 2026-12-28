import { CodeXml, Download, Pencil, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';

import type { FileEntry } from '@shared/ipc-contract.js';
import { IconButton } from '../ui/icon-button.js';

type FileActionsProps = {
  entry: FileEntry;
  /** Left out where the files of this computer are visible, because copying does the same. */
  onDownload?: () => void;
  onEdit: () => void;
  onRename: () => void;
  onDelete: () => void;
};

export function FileActions({ entry, onDownload, onEdit, onRename, onDelete }: FileActionsProps): ReactNode {
  const { name, resolvedType } = entry;
  const isFile = resolvedType === 'file';
  return (
    <>
      {isFile && onDownload && <IconButton icon={Download} label={`Download ${name}`} onClick={onDownload} />}
      {isFile && <IconButton icon={CodeXml} label={`Edit ${name}`} onClick={onEdit} />}
      <IconButton icon={Pencil} label={`Rename ${name}`} onClick={onRename} />
      <IconButton icon={Trash2} label={`Delete ${name}`} onClick={onDelete} />
    </>
  );
}
