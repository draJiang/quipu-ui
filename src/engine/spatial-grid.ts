import type { Rect } from "./types.js";

export interface SpatialEntry {
  index: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const CELL_SIZE = 256;
const MAX_CELL_SPAN = 64;
const COORD_LIMIT = 1e9;

function cellCoord(value: number): number {
  const raw = Math.floor(value / CELL_SIZE);
  if (raw < -COORD_LIMIT) return -COORD_LIMIT;
  if (raw > COORD_LIMIT) return COORD_LIMIT;
  return raw;
}

function cellSpan(x0: number, y0: number, x1: number, y1: number): number {
  return (x1 - x0 + 1) * (y1 - y0 + 1);
}

function cellKey(cx: number, cy: number): string {
  return `${cx},${cy}`;
}

/**
 * Lazy 256x256 spatial hash grid ported directly from quiet-md `canvas::HitIndex`.
 *
 * Key performance property:
 * - On the 1st query after a scene mutation (`nonce` changed), returns `null` so the
 *   caller falls back to a linear scan without wasting work rebuilding the index during
 *   continuous drag gestures (where each frame mutates once and hit-tests at most once).
 * - On the 2nd query at the same `nonce`, builds the cell buckets once; all subsequent
 *   hover, click, link-zone, and viewport-culling queries run in O(1) cell lookups.
 */
export class SpatialGrid {
  private nonce = -1;
  private count = 0;
  private built = false;
  private grid = new Map<string, number[]>();
  private big: number[] = [];

  get isBuilt(): boolean {
    return this.built;
  }

  invalidate(): void {
    this.nonce = -1;
    this.count = 0;
    this.built = false;
    this.grid.clear();
    this.big.length = 0;
  }

  /**
   * Prepare the index for `(nonce, count)`.
   * Returns `false` on the first touch for a new nonce (lazy skip), or `true` once built.
   */
  private prepare(nonce: number, count: number, items: () => Iterable<SpatialEntry>): boolean {
    if (this.nonce !== nonce || this.count !== count) {
      this.nonce = nonce;
      this.count = count;
      this.built = false;
      this.grid.clear();
      this.big.length = 0;
      return false;
    }
    if (!this.built) {
      this.build(items());
    }
    return true;
  }

  build(items: Iterable<SpatialEntry>): void {
    this.grid.clear();
    this.big.length = 0;
    for (const item of items) {
      if (
        !Number.isFinite(item.x0)
        || !Number.isFinite(item.y0)
        || !Number.isFinite(item.x1)
        || !Number.isFinite(item.y1)
      ) {
        this.big.push(item.index);
        continue;
      }
      const cx0 = cellCoord(item.x0);
      const cy0 = cellCoord(item.y0);
      const cx1 = cellCoord(item.x1);
      const cy1 = cellCoord(item.y1);
      if (cellSpan(cx0, cy0, cx1, cy1) > MAX_CELL_SPAN) {
        this.big.push(item.index);
        continue;
      }
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let cy = cy0; cy <= cy1; cy++) {
          const key = cellKey(cx, cy);
          let bucket = this.grid.get(key);
          if (!bucket) {
            bucket = [];
            this.grid.set(key, bucket);
          }
          bucket.push(item.index);
        }
      }
    }
    this.built = true;
  }

  /**
   * Candidate scene indices whose AABB is within `padding` of `(x, y)`, in ascending scene order.
   * Returns `null` when lazy-skipped (1st query after change) or query spans >64 cells.
   */
  queryPoint(
    nonce: number,
    count: number,
    x: number,
    y: number,
    padding: number,
    items: () => Iterable<SpatialEntry>,
  ): number[] | null {
    if (!this.prepare(nonce, count, items)) return null;
    return this.queryCells(x - padding, y - padding, x + padding, y + padding);
  }

  /**
   * Candidate scene indices intersecting `rect`, in ascending scene order.
   * Returns `null` when lazy-skipped or query spans >64 cells (e.g. extreme overview zoom).
   */
  queryRect(
    nonce: number,
    count: number,
    rect: Rect,
    items: () => Iterable<SpatialEntry>,
  ): number[] | null {
    if (!this.prepare(nonce, count, items)) return null;
    return this.queryCells(rect.x, rect.y, rect.x + rect.width, rect.y + rect.height);
  }

  private queryCells(x0: number, y0: number, x1: number, y1: number): number[] | null {
    const cx0 = cellCoord(x0);
    const cy0 = cellCoord(y0);
    const cx1 = cellCoord(x1);
    const cy1 = cellCoord(y1);
    if (cellSpan(cx0, cy0, cx1, cy1) > MAX_CELL_SPAN) return null;

    const candidates = this.big.slice();
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const bucket = this.grid.get(cellKey(cx, cy));
        if (bucket) {
          for (let i = 0; i < bucket.length; i++) candidates.push(bucket[i]!);
        }
      }
    }
    if (candidates.length <= 1) return candidates;
    candidates.sort((a, b) => a - b);
    let write = 1;
    for (let read = 1; read < candidates.length; read++) {
      if (candidates[read] !== candidates[write - 1]) {
        candidates[write++] = candidates[read]!;
      }
    }
    candidates.length = write;
    return candidates;
  }
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.width
    && a.x + a.width >= b.x
    && a.y <= b.y + b.height
    && a.y + a.height >= b.y;
}

export function rectContains(outer: Rect, inner: Rect): boolean {
  return outer.x <= inner.x
    && outer.y <= inner.y
    && outer.x + outer.width >= inner.x + inner.width
    && outer.y + outer.height >= inner.y + inner.height;
}

export function pointInRect(x: number, y: number, rect: Rect, pad = 0): boolean {
  return x >= rect.x - pad
    && y >= rect.y - pad
    && x <= rect.x + rect.width + pad
    && y <= rect.y + rect.height + pad;
}
