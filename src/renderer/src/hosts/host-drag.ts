import type { DragEvent } from 'react';

const DRAG_TYPE = 'application/x-ssh-manager-host';

export function startHostDrag(event: DragEvent, hostId: string): void {
  event.dataTransfer.setData(DRAG_TYPE, hostId);
}

export function isHostDrag(event: DragEvent): boolean {
  return event.dataTransfer.types.includes(DRAG_TYPE);
}

export function readDraggedHost(event: DragEvent): string {
  return event.dataTransfer.getData(DRAG_TYPE);
}
