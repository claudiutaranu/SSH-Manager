import { Download, File, Folder, FolderSymlink, Pencil, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';

import type { FileEntry } from '../../shared/ipc-contract.js';
import { formatSize } from './file-paths.js';
import { IconButton } from './icon-button.js';

type FileRowProps = { entry: FileEntry; onOpen: () => void; onDownload: () => void; onRename: () => void; onDelete: () => void };

const ICON_SIZE = 16;
const ICONS = { directory: Folder, link: FolderSymlink, file: File, other: File } as const;

export function FileRow({ entry, onOpen, onDownload, onRename, onDelete }: FileRowProps): ReactNode {
  const { name, type, size, modifiedAt } = entry;
  const Icon = ICONS[type];
  const canOpen = type === 'directory' || type === 'link';
  const content = <><Icon size={ICON_SIZE} aria-hidden /><span>{name}</span></>;

  return (
    <tr className={type}>
      <td className="name" title={name}>{canOpen ? <button type="button" onClick={onOpen}>{content}</button> : <div>{content}</div>}</td>
      <td className="number">{type === 'file' ? formatSize(size) : ''}</td>
      <td className="number date">{new Date(modifiedAt).toLocaleString('ro', { dateStyle: 'short', timeStyle: 'short' })}</td>
      <td className="row-actions">
        {type === 'file' && <IconButton icon={Download} label={`Descarcă ${name}`} onClick={onDownload} />}
        <IconButton icon={Pencil} label={`Redenumește ${name}`} onClick={onRename} />
        <IconButton icon={Trash2} label={`Șterge ${name}`} onClick={onDelete} />
      </td>
    </tr>
  );
}
