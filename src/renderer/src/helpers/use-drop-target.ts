import { useState, type DragEvent } from 'react';

type DropTarget = {
  /** While something that can be dropped here is above it. */
  isDropTarget: boolean;
  dropHandlers: {
    onDragOver: (event: DragEvent) => void;
    onDragLeave: (event: DragEvent) => void;
    onDrop: (event: DragEvent) => void;
  };
};
type DropOptions = { accepts: (event: DragEvent) => boolean; onDrop: (event: DragEvent) => void };

export function useDropTarget({ accepts, onDrop }: DropOptions): DropTarget {
  const [isDropTarget, setIsDropTarget] = useState(false);
  return {
    isDropTarget,
    dropHandlers: {
      onDragOver: (event) => {
        if (!accepts(event)) return;
        event.preventDefault();
        setIsDropTarget(true);
      },
      onDragLeave: (event) => {
        // Moving over a child also fires "leave". Only a real exit should clear the highlight.
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setIsDropTarget(false);
      },
      onDrop: (event) => {
        setIsDropTarget(false);
        if (!accepts(event)) return;
        event.preventDefault();
        onDrop(event);
      },
    },
  };
}
