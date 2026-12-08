/**
 * Shape drawings: pictures made only of preset shapes in preset colors, so nobody's hand is
 * recognizable. The server holds the canonical list (puzzles apply shape actions with these
 * helpers) and every client renders it the same way with <ShapeSvg>.
 *
 * Coordinates are canvas units on a SHAPE_CANVAS-sized board; x, y is the shape's center.
 */
export type ShapeKind = 'circle' | 'ellipse' | 'rect' | 'triangle' | 'line';

export interface Shape {
  id: string;
  kind: ShapeKind;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Degrees, -180 to 180. */
  rot: number;
  /** Index into SHAPE_PALETTE. */
  color: number;
  /** Stacking order: higher draws on top. */
  z: number;
}

export const SHAPE_KINDS: readonly ShapeKind[] = ['circle', 'ellipse', 'rect', 'triangle', 'line'];
export const SHAPE_CANVAS = { width: 400, height: 300 } as const;
export const MAX_SHAPES = 40;
export const SHAPE_SIZE = { min: 8, max: 400 } as const;
/** Lines are drawn this thick, whatever their h. */
export const LINE_THICKNESS = 6;

/** Twelve colors, picked to stay distinct from each other on the paper-colored board. */
export const SHAPE_PALETTE: readonly { name: string; hex: string }[] = [
  { name: 'black', hex: '#1b1b1f' },
  { name: 'white', hex: '#fdfdfd' },
  { name: 'grey', hex: '#8b8f98' },
  { name: 'red', hex: '#e5484d' },
  { name: 'orange', hex: '#f76b15' },
  { name: 'yellow', hex: '#ffd60a' },
  { name: 'green', hex: '#30a46c' },
  { name: 'blue', hex: '#0b6bcb' },
  { name: 'sky', hex: '#70d6ff' },
  { name: 'purple', hex: '#8e4ec6' },
  { name: 'pink', hex: '#ff8fab' },
  { name: 'brown', hex: '#8d5a3b' },
];

/** A shape edit as sent by a client; the id picks the shape, the rest is what changed. */
export interface ShapePatch {
  id: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  rot?: number;
  color?: number;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isColor = (v: unknown): v is number =>
  Number.isInteger(v) && (v as number) >= 0 && (v as number) < SHAPE_PALETTE.length;

/** The default size of a new shape of this kind. */
function startSize(kind: ShapeKind): { w: number; h: number } {
  switch (kind) {
    case 'circle':
      return { w: 70, h: 70 };
    case 'ellipse':
      return { w: 100, h: 60 };
    case 'rect':
      return { w: 90, h: 60 };
    case 'triangle':
      return { w: 80, h: 70 };
    case 'line':
      return { w: 120, h: LINE_THICKNESS };
  }
}

/**
 * Adds a new shape in the middle of the board, on top. Returns null if it can't (bad kind or
 * color, or the board is full).
 */
export function addShape(
  shapes: readonly Shape[],
  kind: unknown,
  color: unknown,
  id: string,
): Shape[] | null {
  if (!SHAPE_KINDS.includes(kind as ShapeKind) || !isColor(color)) return null;
  if (shapes.length >= MAX_SHAPES) return null;
  const top = shapes.reduce((max, s) => Math.max(max, s.z), 0);
  const shape: Shape = {
    id,
    kind: kind as ShapeKind,
    x: SHAPE_CANVAS.width / 2,
    y: SHAPE_CANVAS.height / 2,
    ...startSize(kind as ShapeKind),
    rot: 0,
    color,
    z: top + 1,
  };
  return [...shapes, shape];
}

/** Rounds to a tenth, so states stay small and comparable. */
const tenth = (v: number) => Math.round(v * 10) / 10;

/** Applies an edit, clamped to the board. Returns null if the patch is malformed. */
export function updateShape(shapes: readonly Shape[], patch: unknown): Shape[] | null {
  if (typeof patch !== 'object' || patch === null) return null;
  const p = patch as Record<string, unknown>;
  const target = shapes.find((s) => s.id === p.id);
  if (!target) return null;
  for (const key of ['x', 'y', 'w', 'h', 'rot'] as const) {
    if (p[key] !== undefined && !isNum(p[key])) return null;
  }
  if (p.color !== undefined && !isColor(p.color)) return null;
  const next: Shape = { ...target };
  if (isNum(p.x)) next.x = tenth(clamp(p.x, 0, SHAPE_CANVAS.width));
  if (isNum(p.y)) next.y = tenth(clamp(p.y, 0, SHAPE_CANVAS.height));
  if (isNum(p.w)) next.w = tenth(clamp(p.w, SHAPE_SIZE.min, SHAPE_SIZE.max));
  if (isNum(p.h)) next.h = tenth(clamp(p.h, SHAPE_SIZE.min, SHAPE_SIZE.max));
  if (isNum(p.rot)) next.rot = tenth((((p.rot + 180) % 360) + 360) % 360) - 180;
  if (isColor(p.color)) next.color = p.color;
  if (next.kind === 'circle') next.h = next.w;
  if (next.kind === 'line') next.h = LINE_THICKNESS;
  return shapes.map((s) => (s.id === target.id ? next : s));
}

/** Removes a shape. Returns null if there's no such shape. */
export function deleteShape(shapes: readonly Shape[], id: unknown): Shape[] | null {
  return shapes.some((s) => s.id === id) ? shapes.filter((s) => s.id !== id) : null;
}

/** Moves a shape one step up or down the stack. Returns null if there's no such shape. */
export function restackShape(
  shapes: readonly Shape[],
  id: unknown,
  direction: unknown,
): Shape[] | null {
  if (direction !== 'forward' && direction !== 'back') return null;
  const ordered = [...shapes].sort((a, b) => a.z - b.z);
  const index = ordered.findIndex((s) => s.id === id);
  if (index < 0) return null;
  const swapWith = direction === 'forward' ? index + 1 : index - 1;
  if (swapWith < 0 || swapWith >= ordered.length) return [...shapes];
  const [a, b] = [ordered[index]!, ordered[swapWith]!];
  return shapes.map((s) =>
    s.id === a.id ? { ...s, z: b.z } : s.id === b.id ? { ...s, z: a.z } : s,
  );
}

/** The shapes in drawing order. */
export function stackOrder(shapes: readonly Shape[]): Shape[] {
  return [...shapes].sort((a, b) => a.z - b.z);
}
