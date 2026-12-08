import type { DrawBatch, PuzzleClientProps } from '@split-signal/shared';
import {
  useEffect,
  useRef,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';

/** How often pen samples are sent while drawing. */
const BATCH_MS = 50;

/** A short random stroke id. getRandomValues works on plain http too (randomUUID doesn't). */
function strokeId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** performance.now() when this bit of ink was drawn (or arrived). */
  at: number;
  /** A CSS color, or 'erase'. */
  color: string;
  /** Thousandths of the canvas width; undefined: the default 4px pen. */
  width: number | undefined;
}

/** A pen: width in thousandths of the canvas width, and a '#rrggbb' color or 'erase'. */
export interface Brush {
  w: number;
  c: string;
}

const DEFAULT_LINE_PX = 4;

interface FadingCanvasProps {
  canDraw: boolean;
  /** The draw prop from PuzzleClientProps: fade time, sending, and incoming strokes. */
  draw: NonNullable<PuzzleClientProps<unknown, unknown>['draw']>;
  /** Rendered underneath the ink (a scene, placed objects). Gets clicks when canDraw is false. */
  overlay?: ReactNode;
  /** Width / height. Coordinates are normalized, so any size lines up. Defaults to 4/3. */
  aspect?: number;
  ownColor?: string;
  incomingColor?: string;
  /**
   * Your pen, sent with every batch so receivers draw it the same (overrides ownColor). Incoming
   * strokes that carry a brush are drawn with it instead of incomingColor.
   */
  brush?: Brush;
  /** Only draw incoming strokes (and clears) from senders this accepts. Defaults to everyone. */
  accept?: (from: string) => boolean;
  /** Changing this wipes the canvas, e.g. when the prompt changes or you press Clear. */
  clearKey?: string | number;
  className?: string;
  style?: CSSProperties;
}

/**
 * A drawing surface where ink fades: every segment fades out over fadeMs (0 means it never
 * fades). Your own strokes go out as batched samples; teammates' strokes come in through the
 * draw stream and are drawn the same way. Nothing here ever enters puzzle state.
 *
 * To clear your own canvas for everyone: send CLEAR_BATCH through draw.send and change clearKey.
 */
export function FadingCanvas({
  canDraw,
  draw,
  overlay,
  aspect = 4 / 3,
  ownColor = '#4cc9f0',
  incomingColor = '#ffc53d',
  brush,
  accept,
  clearKey,
  className,
  style,
}: FadingCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const segments = useRef<Segment[]>([]);
  /** Persistent ink only: how many segments are already on the canvas (-1: redraw everything). */
  const drawn = useRef(-1);
  const fadeMs = draw.fadeMs;
  const acceptRef = useRef(accept);
  useEffect(() => {
    acceptRef.current = accept;
  }, [accept]);

  const wipe = () => {
    segments.current = [];
    drawn.current = -1;
  };

  // A new clearKey wipes the canvas (not on first render: there's nothing to wipe yet).
  const lastKey = useRef(clearKey);
  useEffect(() => {
    if (lastKey.current === clearKey) return;
    lastKey.current = clearKey;
    wipe();
  }, [clearKey]);

  // Incoming strokes: join each batch's points, and to the previous batch of the same stroke.
  useEffect(() => {
    const lastPoint = new Map<string, { x: number; y: number }>();
    return draw.subscribe((from, batch: DrawBatch, receivedAt) => {
      if (acceptRef.current && !acceptRef.current(from)) return;
      if (batch.clear) {
        wipe();
        lastPoint.clear();
        return;
      }
      const key = `${from}:${batch.strokeId}`;
      const lastDt = batch.points.at(-1)?.dt ?? 0;
      let prev = lastPoint.get(key);
      for (const p of batch.points) {
        const at = receivedAt - (lastDt - p.dt);
        if (prev)
          segments.current.push({
            x1: prev.x,
            y1: prev.y,
            x2: p.x,
            y2: p.y,
            at,
            color: batch.c ?? incomingColor,
            width: batch.w,
          });
        prev = { x: p.x, y: p.y };
      }
      if (batch.done) lastPoint.delete(key);
      else if (prev) lastPoint.set(key, prev);
    });
  }, [draw, incomingColor]);

  // Render loop: every frame, drop ink that has fully faded and draw what changed.
  useEffect(() => {
    let frame = 0;
    const render = () => {
      frame = requestAnimationFrame(render);
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx) return;
      const { clientWidth: w, clientHeight: h } = canvas;
      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        drawn.current = -1;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineCap = 'round';
      const now = performance.now();
      // Fading ink redraws every frame. Persistent ink only adds what's new, unless something
      // (a resize, a clear) means starting over.
      let from = 0;
      if (fadeMs > 0) {
        segments.current = segments.current.filter((s) => now - s.at < fadeMs);
        ctx.clearRect(0, 0, w, h);
      } else if (drawn.current < 0) {
        ctx.clearRect(0, 0, w, h);
      } else {
        from = drawn.current;
      }
      const all = segments.current;
      for (let i = from; i < all.length; i++) {
        const s = all[i]!;
        ctx.globalAlpha = fadeMs > 0 ? Math.max(0, 1 - (now - s.at) / fadeMs) : 1;
        ctx.globalCompositeOperation = s.color === 'erase' ? 'destination-out' : 'source-over';
        ctx.strokeStyle = s.color === 'erase' ? '#000' : s.color;
        ctx.lineWidth = s.width === undefined ? DEFAULT_LINE_PX : (s.width / 1000) * w;
        ctx.beginPath();
        ctx.moveTo(s.x1 * w, s.y1 * h);
        ctx.lineTo(s.x2 * w, s.y2 * h);
        ctx.stroke();
      }
      drawn.current = all.length;
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    };
    render();
    return () => cancelAnimationFrame(frame);
  }, [fadeMs]);

  const brushRef = useRef(brush);
  useEffect(() => {
    brushRef.current = brush;
  }, [brush]);

  // Local drawing: collect samples, send one batch every BATCH_MS and a final one on release.
  const stroke = useRef<{
    id: string;
    /** The finger (or pen, or mouse) drawing it; other pointers are ignored until it lifts. */
    pointerId: number;
    /** Samples not sent yet; `at` is performance.now(). */
    pending: Array<{ x: number; y: number; at: number }>;
    last: { x: number; y: number } | null;
    timer: ReturnType<typeof setInterval> | undefined;
  } | null>(null);

  const point = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    };
  };

  const flush = (done: boolean) => {
    const s = stroke.current;
    if (!s) return;
    if (s.pending.length > 0 || done) {
      // dt counts from the batch's first sample, so it stays small (a batch spans ~50ms).
      const base = s.pending[0]?.at ?? 0;
      draw.send({
        strokeId: s.id,
        points: s.pending.map((p) => ({ x: p.x, y: p.y, dt: Math.min(1000, p.at - base) })),
        done,
        ...(brushRef.current ?? {}),
      });
      s.pending = [];
    }
  };

  const end = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const s = stroke.current;
    if (!s || e.pointerId !== s.pointerId) return;
    clearInterval(s.timer);
    flush(true);
    stroke.current = null;
  };

  useEffect(
    () => () => {
      if (stroke.current) clearInterval(stroke.current.timer);
    },
    [],
  );

  return (
    <div
      className={className}
      style={{ position: 'relative', width: '100%', aspectRatio: aspect, ...style }}
    >
      {overlay && <div style={{ position: 'absolute', inset: 0 }}>{overlay}</div>}
      <canvas
        ref={canvasRef}
        aria-label={canDraw ? 'Drawing surface' : 'Incoming ink'}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          touchAction: 'none',
          pointerEvents: canDraw ? 'auto' : 'none',
          cursor: canDraw ? 'crosshair' : 'default',
        }}
        onPointerDown={(e) => {
          // One stroke at a time: a second finger or a resting palm doesn't start another.
          if (!canDraw || stroke.current) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const p = point(e);
          stroke.current = {
            id: strokeId(),
            pointerId: e.pointerId,
            pending: [{ ...p, at: performance.now() }],
            last: p,
            timer: setInterval(() => flush(false), BATCH_MS),
          };
        }}
        onPointerMove={(e) => {
          const s = stroke.current;
          if (!s || e.pointerId !== s.pointerId) return;
          const p = point(e);
          const now = performance.now();
          if (s.last) {
            segments.current.push({
              x1: s.last.x,
              y1: s.last.y,
              x2: p.x,
              y2: p.y,
              at: now,
              color: brushRef.current?.c ?? ownColor,
              width: brushRef.current?.w,
            });
          }
          s.last = p;
          s.pending.push({ ...p, at: now });
        }}
        onPointerUp={end}
        onPointerCancel={end}
      />
    </div>
  );
}
