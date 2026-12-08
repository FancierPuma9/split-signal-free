import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import styles from './ShapeCanvas.module.css';
import {
  LINE_THICKNESS,
  MAX_SHAPES,
  SHAPE_CANVAS,
  SHAPE_KINDS,
  SHAPE_PALETTE,
  SHAPE_SIZE,
  stackOrder,
  type Shape,
  type ShapeKind,
  type ShapePatch,
} from './shapes';

const PAPER = '#f3efe6';
const OUTLINE = 'rgba(0, 0, 0, 0.35)';

/** One shape, centered on its x, y and rotated. Pure: the same shape always draws the same. */
function ShapeMark({ shape }: { shape: Shape }) {
  const fill = SHAPE_PALETTE[shape.color]?.hex ?? '#000';
  const { w, h } = shape;
  const common = { fill, stroke: OUTLINE, strokeWidth: 1.5 };
  let mark;
  switch (shape.kind) {
    case 'circle':
      mark = <circle r={w / 2} {...common} />;
      break;
    case 'ellipse':
      mark = <ellipse rx={w / 2} ry={h / 2} {...common} />;
      break;
    case 'rect':
      mark = <rect x={-w / 2} y={-h / 2} width={w} height={h} {...common} />;
      break;
    case 'triangle':
      mark = <polygon points={`0,${-h / 2} ${w / 2},${h / 2} ${-w / 2},${h / 2}`} {...common} />;
      break;
    case 'line':
      mark = (
        <line
          x1={-w / 2}
          x2={w / 2}
          y1={0}
          y2={0}
          stroke={fill}
          strokeWidth={LINE_THICKNESS}
          strokeLinecap="round"
        />
      );
      break;
  }
  return <g transform={`translate(${shape.x} ${shape.y}) rotate(${shape.rot})`}>{mark}</g>;
}

/** A shape drawing, read-only. Deterministic SVG from the shape list, at any size. */
export function ShapeSvg({ shapes, label }: { shapes: readonly Shape[]; label?: string }) {
  return (
    <svg
      className={styles.board}
      viewBox={`0 0 ${SHAPE_CANVAS.width} ${SHAPE_CANVAS.height}`}
      role="img"
      aria-label={label ?? 'A drawing made of shapes'}
    >
      <rect width={SHAPE_CANVAS.width} height={SHAPE_CANVAS.height} fill={PAPER} />
      {stackOrder(shapes).map((shape) => (
        <ShapeMark key={shape.id} shape={shape} />
      ))}
    </svg>
  );
}

/** A small picture of a shape kind, for the toolbar. */
function KindIcon({ kind }: { kind: ShapeKind }) {
  const props = { fill: 'currentColor' };
  return (
    <svg viewBox="-12 -12 24 24" width="22" height="22" aria-hidden="true">
      {kind === 'circle' && <circle r={9} {...props} />}
      {kind === 'ellipse' && <ellipse rx={11} ry={6.5} {...props} />}
      {kind === 'rect' && <rect x={-10} y={-7} width={20} height={14} {...props} />}
      {kind === 'triangle' && <polygon points="0,-9 10,8 -10,8" {...props} />}
      {kind === 'line' && (
        <line x1={-10} y1={6} x2={10} y2={-6} stroke="currentColor" strokeWidth={3.5} />
      )}
    </svg>
  );
}

const KIND_NAMES: Record<ShapeKind, string> = {
  circle: 'Circle',
  ellipse: 'Oval',
  rect: 'Rectangle',
  triangle: 'Triangle',
  line: 'Line',
};

type Drag =
  | { mode: 'move'; id: string; pointerId: number; dx: number; dy: number }
  | { mode: 'resize'; id: string; pointerId: number }
  | { mode: 'rotate'; id: string; pointerId: number };

interface ShapeCanvasProps {
  /** The server's shape list (the canonical drawing). */
  shapes: readonly Shape[];
  onAdd: (kind: ShapeKind, color: number) => void;
  onUpdate: (patch: ShapePatch) => void;
  onDelete: (id: string) => void;
  onRestack: (id: string, direction: 'forward' | 'back') => void;
  disabled?: boolean;
}

/**
 * Draw with preset shapes only: add, move, resize, rotate, recolor, restack, delete. No freehand,
 * no text. Every edit is sent as an action; while you drag, your copy moves at once and the
 * server's copy catches up when you let go.
 */
export function ShapeCanvas({
  shapes,
  onAdd,
  onUpdate,
  onDelete,
  onRestack,
  disabled,
}: ShapeCanvasProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [color, setColor] = useState(0);
  /** Your edit in progress, drawn over the server's copy until you let go. */
  const [draft, setDraft] = useState<Shape | null>(null);
  const drag = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState(false);
  /** After you add a shape: the ids there were before, so the new one can be selected. */
  const [addedFrom, setAddedFrom] = useState<ReadonlySet<string> | null>(null);
  const fresh = addedFrom ? shapes.filter((s) => !addedFrom.has(s.id)) : [];
  const newest = fresh.length > 0 ? fresh.reduce((a, b) => (b.z > a.z ? b : a)) : null;
  const selected = newest?.id ?? picked;
  const setSelected = (id: string | null) => {
    setAddedFrom(null);
    setPicked(id);
  };

  const current = shapes.find((s) => s.id === selected) ?? null;
  // Your draft shows while you drag, and after, until the server's copy catches up with it.
  const caughtUp =
    !!draft &&
    !!current &&
    !dragging &&
    Math.abs(current.x - draft.x) < 0.2 &&
    Math.abs(current.y - draft.y) < 0.2 &&
    Math.abs(current.w - draft.w) < 0.2 &&
    Math.abs(current.h - draft.h) < 0.2 &&
    Math.abs(current.rot - draft.rot) < 0.2;
  const shown =
    draft && current && draft.id === current.id && !caughtUp
      ? { ...draft, color: current.color }
      : current;
  const view = shapes.map((s) => (shown && s.id === shown.id ? shown : s));

  const toBoard = (e: { clientX: number; clientY: number }) => {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (!svg || !matrix) return { x: 0, y: 0 };
    const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
    return { x: point.x, y: point.y };
  };

  const start = (e: ReactPointerEvent, next: Drag, shape: Shape) => {
    if (disabled) return;
    e.stopPropagation();
    svgRef.current?.setPointerCapture(e.pointerId);
    drag.current = next;
    setDragging(true);
    setSelected(shape.id);
    setDraft(shape);
  };

  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId || !draft) return;
    const p = toBoard(e);
    if (d.mode === 'move') {
      setDraft({
        ...draft,
        x: Math.min(SHAPE_CANVAS.width, Math.max(0, p.x - d.dx)),
        y: Math.min(SHAPE_CANVAS.height, Math.max(0, p.y - d.dy)),
      });
    } else if (d.mode === 'resize') {
      // The pointer's offset from the center, in the shape's own (unrotated) frame.
      const a = (-draft.rot * Math.PI) / 180;
      const ox = p.x - draft.x;
      const oy = p.y - draft.y;
      const lx = ox * Math.cos(a) - oy * Math.sin(a);
      const ly = ox * Math.sin(a) + oy * Math.cos(a);
      const size = (v: number) =>
        Math.min(SHAPE_SIZE.max, Math.max(SHAPE_SIZE.min, 2 * Math.abs(v)));
      if (draft.kind === 'circle') {
        const d = Math.max(size(lx), size(ly));
        setDraft({ ...draft, w: d, h: d });
      } else {
        setDraft({ ...draft, w: size(lx), h: draft.kind === 'line' ? draft.h : size(ly) });
      }
    } else {
      const angle = (Math.atan2(p.y - draft.y, p.x - draft.x) * 180) / Math.PI + 90;
      // Snap to 15° steps, which makes level and upright easy to hit.
      const snapped = Math.round(angle / 15) * 15;
      setDraft({ ...draft, rot: ((((snapped + 180) % 360) + 360) % 360) - 180 });
    }
  };

  const onUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
    const base = shapes.find((s) => s.id === d.id);
    if (draft && base) {
      const patch: ShapePatch = { id: draft.id };
      if (draft.x !== base.x) patch.x = draft.x;
      if (draft.y !== base.y) patch.y = draft.y;
      if (draft.w !== base.w) patch.w = draft.w;
      if (draft.h !== base.h) patch.h = draft.h;
      if (draft.rot !== base.rot) patch.rot = draft.rot;
      if (Object.keys(patch).length > 1) onUpdate(patch);
    }
    // Keep the draft until the server's copy arrives, so the shape doesn't jump back.
  };

  const pickColor = (index: number) => {
    setColor(index);
    if (current && !disabled) onUpdate({ id: current.id, color: index });
  };

  // Handle positions for the selected shape, in board units.
  const handles =
    shown &&
    (() => {
      const a = (shown.rot * Math.PI) / 180;
      const rotate = (lx: number, ly: number) => ({
        x: shown.x + lx * Math.cos(a) - ly * Math.sin(a),
        y: shown.y + lx * Math.sin(a) + ly * Math.cos(a),
      });
      const halfH = shown.kind === 'line' ? 10 : shown.h / 2;
      return {
        corner: rotate(shown.w / 2, halfH),
        knob: rotate(0, -halfH - 22),
        top: rotate(0, -halfH),
      };
    })();

  return (
    <div className={styles.editor}>
      <div className={styles.toolbar} role="toolbar" aria-label="Shapes">
        {SHAPE_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            className={styles.tool}
            disabled={disabled || shapes.length >= MAX_SHAPES}
            title={`Add a ${KIND_NAMES[kind].toLowerCase()}`}
            aria-label={`Add a ${KIND_NAMES[kind].toLowerCase()}`}
            onClick={() => {
              setAddedFrom(new Set(shapes.map((s) => s.id)));
              onAdd(kind, color);
            }}
          >
            <KindIcon kind={kind} />
          </button>
        ))}
        <span className={styles.count}>
          {shapes.length}/{MAX_SHAPES}
        </span>
      </div>
      <div className={styles.palette} role="radiogroup" aria-label="Color">
        {SHAPE_PALETTE.map((c, i) => (
          <button
            key={c.name}
            type="button"
            role="radio"
            aria-checked={(current?.color ?? color) === i}
            aria-label={c.name}
            title={c.name}
            className={styles.swatch}
            style={{ background: c.hex }}
            disabled={disabled}
            onClick={() => pickColor(i)}
          />
        ))}
      </div>
      <svg
        ref={svgRef}
        className={`${styles.board} ${styles.editable}`}
        viewBox={`0 0 ${SHAPE_CANVAS.width} ${SHAPE_CANVAS.height}`}
        role="application"
        aria-label="Drawing board"
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerDown={() => {
          if (!drag.current) setSelected(null);
        }}
      >
        <rect width={SHAPE_CANVAS.width} height={SHAPE_CANVAS.height} fill={PAPER} />
        {stackOrder(view).map((shape) => (
          <g
            key={shape.id}
            className={styles.shape}
            onPointerDown={(e) => {
              const p = toBoard(e);
              start(
                e,
                {
                  mode: 'move',
                  id: shape.id,
                  pointerId: e.pointerId,
                  dx: p.x - shape.x,
                  dy: p.y - shape.y,
                },
                shape,
              );
            }}
          >
            <ShapeMark shape={shape} />
          </g>
        ))}
        {shown && handles && !disabled && (
          <g className={styles.handles}>
            <line
              x1={handles.top.x}
              y1={handles.top.y}
              x2={handles.knob.x}
              y2={handles.knob.y}
              stroke="#0b6bcb"
              strokeWidth={1.5}
            />
            <circle
              cx={handles.knob.x}
              cy={handles.knob.y}
              r={9}
              className={styles.knob}
              onPointerDown={(e) =>
                start(e, { mode: 'rotate', id: shown.id, pointerId: e.pointerId }, shown)
              }
            >
              <title>Rotate</title>
            </circle>
            <rect
              x={handles.corner.x - 9}
              y={handles.corner.y - 9}
              width={18}
              height={18}
              className={styles.knob}
              onPointerDown={(e) =>
                start(e, { mode: 'resize', id: shown.id, pointerId: e.pointerId }, shown)
              }
            >
              <title>Resize</title>
            </rect>
          </g>
        )}
      </svg>
      <div className={styles.actions}>
        <button
          type="button"
          disabled={disabled || !current}
          onClick={() => current && onRestack(current.id, 'back')}
        >
          Send back
        </button>
        <button
          type="button"
          disabled={disabled || !current}
          onClick={() => current && onRestack(current.id, 'forward')}
        >
          Bring forward
        </button>
        <button
          type="button"
          className={styles.delete}
          disabled={disabled || !current}
          onClick={() => {
            if (!current) return;
            onDelete(current.id);
            setSelected(null);
          }}
        >
          Delete
        </button>
      </div>
    </div>
  );
}
