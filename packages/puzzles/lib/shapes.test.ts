import { describe, expect, it } from 'vitest';
import {
  LINE_THICKNESS,
  MAX_SHAPES,
  SHAPE_CANVAS,
  addShape,
  deleteShape,
  restackShape,
  stackOrder,
  updateShape,
  type Shape,
} from './shapes';

const add = (shapes: Shape[], kind: string, id: string, color = 0) =>
  addShape(shapes, kind, color, id)!;

describe('shapes', () => {
  it('adds shapes on top, in the middle, up to the cap', () => {
    let shapes = add([], 'circle', 'a');
    shapes = add(shapes, 'rect', 'b', 3);
    expect(shapes[1]).toMatchObject({ kind: 'rect', color: 3, z: 2, x: SHAPE_CANVAS.width / 2 });
    expect(addShape(shapes, 'star', 0, 'c')).toBeNull();
    expect(addShape(shapes, 'rect', 12, 'c')).toBeNull();
    let full: Shape[] = [];
    for (let i = 0; i < MAX_SHAPES; i++) full = add(full, 'line', `s${i}`);
    expect(addShape(full, 'line', 0, 'x')).toBeNull();
  });

  it('clamps edits to the board and keeps circles round and lines thin', () => {
    const shapes = add(add([], 'circle', 'a'), 'line', 'b');
    const moved = updateShape(shapes, { id: 'a', x: -50, y: 9999, w: 3, h: 200, rot: 270 })!;
    expect(moved[0]).toMatchObject({ x: 0, y: SHAPE_CANVAS.height, w: 8, h: 8, rot: -90 });
    expect(updateShape(shapes, { id: 'b', h: 90 })![1]!.h).toBe(LINE_THICKNESS);
    expect(updateShape(shapes, { id: 'nope', x: 1 })).toBeNull();
    expect(updateShape(shapes, { id: 'a', x: 'left' })).toBeNull();
    expect(updateShape(shapes, { id: 'a', color: 99 })).toBeNull();
  });

  it('restacks and deletes', () => {
    let shapes = add(add(add([], 'circle', 'a'), 'rect', 'b'), 'triangle', 'c');
    shapes = restackShape(shapes, 'a', 'forward')!;
    expect(stackOrder(shapes).map((s) => s.id)).toEqual(['b', 'a', 'c']);
    shapes = restackShape(shapes, 'c', 'forward')!;
    expect(stackOrder(shapes).map((s) => s.id)).toEqual(['b', 'a', 'c']);
    expect(restackShape(shapes, 'c', 'sideways')).toBeNull();
    expect(deleteShape(shapes, 'a')!.map((s) => s.id)).toEqual(['b', 'c']);
    expect(deleteShape(shapes, 'zzz')).toBeNull();
  });
});
