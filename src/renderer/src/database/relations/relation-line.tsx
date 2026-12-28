import { BaseEdge, getBezierPath, Position, type Edge, type EdgeProps } from '@xyflow/react';
import type { ReactNode } from 'react';

export type RelationEdge = Edge<{ isOneToOne: boolean; isWithinTable: boolean; hasPulse: boolean }, 'relation'>;

const SIGN_LENGTH = 11;
const SIGN_HALF_WIDTH = 5;
const LOOP_WIDTH = 70;
const PULSE_RADIUS = 3.5;
/** The style sheet repeats the journey this often. */
const PULSE_CYCLE_SECONDS = 6;
/** Lines take turns, so they do not all light up at once. */
const PULSE_STAGGER_SECONDS = 0.7;

type End = { x: number; y: number; position: Position };

/** One step away from the card. */
const OUTWARD: Record<Position, { x: number; y: number }> = {
  [Position.Left]: { x: -1, y: 0 },
  [Position.Right]: { x: 1, y: 0 },
  [Position.Top]: { x: 0, y: -1 },
  [Position.Bottom]: { x: 0, y: 1 },
};

/** The usual signs of such diagrams: three toes for "many", a bar for "one". */
function drawSign({ x, y, position }: End, isMany: boolean): string {
  const outward = OUTWARD[position];
  const tip = { x: x + outward.x * SIGN_LENGTH, y: y + outward.y * SIGN_LENGTH };
  // Along the edge of the card.
  const side = { x: outward.y * SIGN_HALF_WIDTH, y: outward.x * SIGN_HALF_WIDTH };
  const across = ({ x: middleX, y: middleY }: { x: number; y: number }, sign: 1 | -1): string =>
    `${middleX + sign * side.x} ${middleY + sign * side.y}`;
  return isMany
    ? `M ${across({ x, y }, -1)} L ${tip.x} ${tip.y} L ${across({ x, y }, 1)}`
    : `M ${across(tip, -1)} L ${across(tip, 1)}`;
}

export function RelationLine(props: EdgeProps<RelationEdge>): ReactNode {
  const { id, sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, data } = props;
  const [curve] = getBezierPath(props);
  const loopX = sourceX + LOOP_WIDTH;
  const loop = `M ${sourceX} ${sourceY} C ${loopX} ${sourceY} ${loopX} ${targetY} ${targetX} ${targetY}`;
  const path = data?.isWithinTable === true ? loop : curve;
  const isMany = data?.isOneToOne !== true;

  return (
    <>
      <BaseEdge id={id} path={path} />
      <path className="relation-sign" d={drawSign({ x: sourceX, y: sourceY, position: sourcePosition }, isMany)} />
      <path className="relation-sign" d={drawSign({ x: targetX, y: targetY, position: targetPosition }, false)} />
      {data?.hasPulse === true && (
        <circle
          className="relation-pulse"
          r={PULSE_RADIUS}
          style={{
            offsetPath: `path("${path}")`,
            animationDelay: `${(Number(id) * PULSE_STAGGER_SECONDS) % PULSE_CYCLE_SECONDS}s`,
          }}
        />
      )}
    </>
  );
}
