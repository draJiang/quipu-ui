import type { Rect } from "./types.js";

export const ALIGNMENT_SNAP_PX = 6;
export const ALIGNMENT_MATCH_EPS_PX = 0.5;
export const MIN_SPACING_GAP_SCREEN_PX = 2;

export interface AlignmentLine {
  axis: "vertical" | "horizontal";
  pos: number;
  start: number;
  end: number;
}

export interface SpacingGuide {
  axis: "horizontal" | "vertical";
  from: number;
  to: number;
  bandStart: number;
  bandEnd: number;
}

export interface AlignmentGuideState {
  lines: readonly AlignmentLine[];
  spacings: readonly SpacingGuide[];
}

export interface AlignmentTarget {
  id: string;
  rect: Rect;
  kind: "card" | "group";
  /** True when the target group's interior overlaps the dragged card(s): snap center only, never outer borders. */
  centerOnly: boolean;
}

export interface ComputeAlignmentSnapInput {
  movingRect: Rect;
  movingKind: "card" | "group";
  targets: readonly AlignmentTarget[];
  zoom: number;
  lockX?: boolean;
  lockY?: boolean;
}

export interface AlignmentSnapResult {
  dx: number;
  dy: number;
  guides: AlignmentGuideState | null;
}

interface AxisCandidate {
  delta: number;
  abs: number;
  priority: number;
}

interface GapPeer {
  id: string;
  rect: Rect;
}

function overlap1D(a0: number, a1: number, b0: number, b1: number): [number, number] | null {
  const start = Math.max(a0, b0);
  const end = Math.min(a1, b1);
  return end > start ? [start, end] : null;
}

/** Strict interior overlap (touching edges alone do not count as overlapping). */
export function rectInteriorsOverlap(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width
    && a.x + a.width > b.x
    && a.y < b.y + b.height
    && a.y + a.height > b.y
  );
}

/** Union bounding box of non-empty rects. */
export function computeUnionRect(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.width > maxX) maxX = r.x + r.width;
    if (r.y + r.height > maxY) maxY = r.y + r.height;
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
    return null;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Lock drag delta to the dominant axis while Shift is held. */
export function applyShiftAxisLock(
  dx: number,
  dy: number,
  shiftKey: boolean,
): { dx: number; dy: number; lockX: boolean; lockY: boolean } {
  if (!shiftKey || (dx === 0 && dy === 0)) {
    return { dx, dy, lockX: false, lockY: false };
  }
  if (Math.abs(dx) >= Math.abs(dy)) {
    return { dx, dy: 0, lockX: false, lockY: true };
  }
  return { dx: 0, dy, lockX: true, lockY: false };
}

function considerAxisCandidate(
  best: AxisCandidate | null,
  delta: number,
  priority: number,
  snapTol: number,
  tieEps: number,
): AxisCandidate | null {
  const abs = Math.abs(delta);
  if (abs > snapTol) return best;
  if (
    !best
    || abs < best.abs - tieEps
    || (Math.abs(abs - best.abs) <= tieEps && priority < best.priority)
  ) {
    return { delta, abs, priority };
  }
  return best;
}

function rectStart(r: Rect, axis: "horizontal" | "vertical"): number {
  return axis === "horizontal" ? r.x : r.y;
}

function rectSize(r: Rect, axis: "horizontal" | "vertical"): number {
  return axis === "horizontal" ? r.width : r.height;
}

function rectEnd(r: Rect, axis: "horizontal" | "vertical"): number {
  return axis === "horizontal" ? r.x + r.width : r.y + r.height;
}

function crossOverlap(a: Rect, b: Rect, axis: "horizontal" | "vertical"): [number, number] | null {
  return axis === "horizontal"
    ? overlap1D(a.y, a.y + a.height, b.y, b.y + b.height)
    : overlap1D(a.x, a.x + a.width, b.x, b.x + b.width);
}

function findNearestBefore(
  anchorStart: number,
  peers: readonly GapPeer[],
  axis: "horizontal" | "vertical",
  snapTol: number,
  overlapWith?: Rect,
): GapPeer | null {
  let best: GapPeer | null = null;
  let bestEnd = -Infinity;
  for (const peer of peers) {
    if (overlapWith && !crossOverlap(peer.rect, overlapWith, axis)) continue;
    const end = rectEnd(peer.rect, axis);
    if (end < anchorStart + snapTol && end > bestEnd) {
      bestEnd = end;
      best = peer;
    }
  }
  return best;
}

function findNearestAfter(
  anchorEnd: number,
  peers: readonly GapPeer[],
  axis: "horizontal" | "vertical",
  snapTol: number,
  overlapWith?: Rect,
): GapPeer | null {
  let best: GapPeer | null = null;
  let bestStart = Infinity;
  for (const peer of peers) {
    if (overlapWith && !crossOverlap(peer.rect, overlapWith, axis)) continue;
    const start = rectStart(peer.rect, axis);
    if (start > anchorEnd - snapTol && start < bestStart) {
      bestStart = start;
      best = peer;
    }
  }
  return best;
}

function findSpacingCandidates(
  movingRect: Rect,
  peers: readonly GapPeer[],
  axis: "horizontal" | "vertical",
  snapTol: number,
  minGap: number,
): number[] {
  if (peers.length < 2) return [];
  const deltas: number[] = [];
  const mStart = rectStart(movingRect, axis);
  const mSize = rectSize(movingRect, axis);
  const mEnd = mStart + mSize;

  const leftPeer = findNearestBefore(mStart, peers, axis, snapTol);
  const rightPeer = findNearestAfter(mEnd, peers, axis, snapTol);

  // 1. Middle equal gap: L - g - [M] - g - R
  if (leftPeer && rightPeer && leftPeer.id !== rightPeer.id) {
    const lEnd = rectEnd(leftPeer.rect, axis);
    const rStart = rectStart(rightPeer.rect, axis);
    const span = rStart - lEnd;
    if (span > mSize + 2 * minGap) {
      const targetStart = lEnd + (span - mSize) / 2;
      deltas.push(targetStart - mStart);
    }
  }

  // 2. Extend right/down: A - g - B - g - [M]
  if (leftPeer) {
    const b = leftPeer;
    const bStart = rectStart(b.rect, axis);
    const bEnd = rectEnd(b.rect, axis);
    const rest = peers.filter(p => p.id !== b.id);
    const a = findNearestBefore(bStart - minGap, rest, axis, 0, b.rect);
    if (a) {
      const gap = bStart - rectEnd(a.rect, axis);
      if (gap >= minGap) {
        const targetStart = bEnd + gap;
        deltas.push(targetStart - mStart);
      }
    }
  }

  // 3. Extend left/up: [M] - g - A - g - B
  if (rightPeer) {
    const a = rightPeer;
    const aStart = rectStart(a.rect, axis);
    const aEnd = rectEnd(a.rect, axis);
    const rest = peers.filter(p => p.id !== a.id);
    const b = findNearestAfter(aEnd + minGap, rest, axis, 0, a.rect);
    if (b) {
      const gap = rectStart(b.rect, axis) - aEnd;
      if (gap >= minGap) {
        const targetStart = aStart - gap - mSize;
        deltas.push(targetStart - mStart);
      }
    }
  }

  return deltas;
}

function mergeLine(lines: AlignmentLine[], next: AlignmentLine, matchEps: number): void {
  for (const existing of lines) {
    if (existing.axis === next.axis && Math.abs(existing.pos - next.pos) <= matchEps) {
      existing.start = Math.min(existing.start, next.start);
      existing.end = Math.max(existing.end, next.end);
      return;
    }
  }
  lines.push(next);
}

function addSpacingGuide(spacings: SpacingGuide[], next: SpacingGuide, matchEps: number): void {
  for (const existing of spacings) {
    if (
      existing.axis === next.axis
      && Math.abs(existing.from - next.from) <= matchEps
      && Math.abs(existing.to - next.to) <= matchEps
    ) {
      return;
    }
  }
  spacings.push(next);
}

function collectAxisSpacings(
  snappedRect: Rect,
  peers: readonly GapPeer[],
  axis: "horizontal" | "vertical",
  minGap: number,
  matchEps: number,
  out: SpacingGuide[],
): void {
  if (peers.length < 2) return;
  const gapTol = matchEps * 2;
  const mStart = rectStart(snappedRect, axis);
  const mEnd = rectEnd(snappedRect, axis);

  const leftPeer = findNearestBefore(mStart, peers, axis, 0);
  const rightPeer = findNearestAfter(mEnd, peers, axis, 0);

  // 1. Middle equal gap: L - g1 - [M] - g2 - R
  if (leftPeer && rightPeer && leftPeer.id !== rightPeer.id) {
    const lEnd = rectEnd(leftPeer.rect, axis);
    const rStart = rectStart(rightPeer.rect, axis);
    const g1 = mStart - lEnd;
    const g2 = rStart - mEnd;
    if (g1 >= minGap && g2 >= minGap && Math.abs(g1 - g2) <= gapTol) {
      const b1 = crossOverlap(leftPeer.rect, snappedRect, axis);
      const b2 = crossOverlap(snappedRect, rightPeer.rect, axis);
      if (b1 && b2) {
        addSpacingGuide(out, { axis, from: lEnd, to: mStart, bandStart: b1[0], bandEnd: b1[1] }, matchEps);
        addSpacingGuide(out, { axis, from: mEnd, to: rStart, bandStart: b2[0], bandEnd: b2[1] }, matchEps);
      }
    }
  }

  // 2. Extend right/down: A - g1 - B - g2 - [M]
  if (leftPeer) {
    const b = leftPeer;
    const bStart = rectStart(b.rect, axis);
    const bEnd = rectEnd(b.rect, axis);
    const rest = peers.filter(p => p.id !== b.id);
    const a = findNearestBefore(bStart - minGap, rest, axis, 0, b.rect);
    if (a) {
      const aEnd = rectEnd(a.rect, axis);
      const g1 = bStart - aEnd;
      const g2 = mStart - bEnd;
      if (g1 >= minGap && g2 >= minGap && Math.abs(g1 - g2) <= gapTol) {
        const b1 = crossOverlap(a.rect, b.rect, axis);
        const b2 = crossOverlap(b.rect, snappedRect, axis);
        if (b1 && b2) {
          addSpacingGuide(out, { axis, from: aEnd, to: bStart, bandStart: b1[0], bandEnd: b1[1] }, matchEps);
          addSpacingGuide(out, { axis, from: bEnd, to: mStart, bandStart: b2[0], bandEnd: b2[1] }, matchEps);
        }
      }
    }
  }

  // 3. Extend left/up: [M] - g1 - A - g2 - B
  if (rightPeer) {
    const a = rightPeer;
    const aStart = rectStart(a.rect, axis);
    const aEnd = rectEnd(a.rect, axis);
    const rest = peers.filter(p => p.id !== a.id);
    const b = findNearestAfter(aEnd + minGap, rest, axis, 0, a.rect);
    if (b) {
      const bStart = rectStart(b.rect, axis);
      const g1 = aStart - mEnd;
      const g2 = bStart - aEnd;
      if (g1 >= minGap && g2 >= minGap && Math.abs(g1 - g2) <= gapTol) {
        const b1 = crossOverlap(snappedRect, a.rect, axis);
        const b2 = crossOverlap(a.rect, b.rect, axis);
        if (b1 && b2) {
          addSpacingGuide(out, { axis, from: mEnd, to: aStart, bandStart: b1[0], bandEnd: b1[1] }, matchEps);
          addSpacingGuide(out, { axis, from: aEnd, to: bStart, bandStart: b2[0], bandEnd: b2[1] }, matchEps);
        }
      }
    }
  }
}

/**
 * Compute snapped translation delta and active local guide geometry for a drag move.
 * Supports edge-to-edge, center-to-center, and equal-spacing (middle & outer extend)
 * snapping using a zoom-invariant screen-pixel threshold.
 */
export function computeAlignmentSnap(input: ComputeAlignmentSnapInput): AlignmentSnapResult {
  const { movingRect, movingKind, targets, zoom, lockX = false, lockY = false } = input;
  if (targets.length === 0 || (lockX && lockY)) {
    return { dx: 0, dy: 0, guides: null };
  }

  const safeZoom = Math.max(zoom, 0.05);
  const snapTol = ALIGNMENT_SNAP_PX / safeZoom;
  const matchEps = Math.max(0.01, ALIGNMENT_MATCH_EPS_PX / safeZoom);
  const tieEps = 0.25 / safeZoom;
  const minGap = Math.max(1, MIN_SPACING_GAP_SCREEN_PX / safeZoom);

  let bestX: AxisCandidate | null = null;
  let bestY: AxisCandidate | null = null;

  const mLeft = movingRect.x;
  const mRight = movingRect.x + movingRect.width;
  const mCenterX = movingRect.x + movingRect.width / 2;
  const mTop = movingRect.y;
  const mBottom = movingRect.y + movingRect.height;
  const mCenterY = movingRect.y + movingRect.height / 2;

  // 1. Edge-to-edge and center-to-center candidates (priority 0).
  for (const target of targets) {
    const r = target.rect;
    if (!lockX) {
      bestX = considerAxisCandidate(bestX, (r.x + r.width / 2) - mCenterX, 0, snapTol, tieEps);
      if (!target.centerOnly) {
        bestX = considerAxisCandidate(bestX, r.x - mLeft, 0, snapTol, tieEps);
        bestX = considerAxisCandidate(bestX, (r.x + r.width) - mLeft, 0, snapTol, tieEps);
        bestX = considerAxisCandidate(bestX, r.x - mRight, 0, snapTol, tieEps);
        bestX = considerAxisCandidate(bestX, (r.x + r.width) - mRight, 0, snapTol, tieEps);
      }
    }
    if (!lockY) {
      bestY = considerAxisCandidate(bestY, (r.y + r.height / 2) - mCenterY, 0, snapTol, tieEps);
      if (!target.centerOnly) {
        bestY = considerAxisCandidate(bestY, r.y - mTop, 0, snapTol, tieEps);
        bestY = considerAxisCandidate(bestY, (r.y + r.height) - mTop, 0, snapTol, tieEps);
        bestY = considerAxisCandidate(bestY, r.y - mBottom, 0, snapTol, tieEps);
        bestY = considerAxisCandidate(bestY, (r.y + r.height) - mBottom, 0, snapTol, tieEps);
      }
    }
  }

  // 2. Equal-spacing candidates among same-kind non-containing peers (priority 1).
  const hPeers: GapPeer[] = !lockX
    ? targets.filter(t => !t.centerOnly && t.kind === movingKind && crossOverlap(movingRect, t.rect, "horizontal") !== null)
    : [];
  if (!lockX && hPeers.length >= 2) {
    for (const delta of findSpacingCandidates(movingRect, hPeers, "horizontal", snapTol, minGap)) {
      bestX = considerAxisCandidate(bestX, delta, 1, snapTol, tieEps);
    }
  }

  const vPeers: GapPeer[] = !lockY
    ? targets.filter(t => !t.centerOnly && t.kind === movingKind && crossOverlap(movingRect, t.rect, "vertical") !== null)
    : [];
  if (!lockY && vPeers.length >= 2) {
    for (const delta of findSpacingCandidates(movingRect, vPeers, "vertical", snapTol, minGap)) {
      bestY = considerAxisCandidate(bestY, delta, 1, snapTol, tieEps);
    }
  }

  const dx = bestX ? bestX.delta : 0;
  const dy = bestY ? bestY.delta : 0;
  const snapped: Rect = {
    x: movingRect.x + dx,
    y: movingRect.y + dy,
    width: movingRect.width,
    height: movingRect.height,
  };

  // 3. Collect local alignment lines matching snapped position.
  const lines: AlignmentLine[] = [];
  if (!lockX && bestX) {
    const xChecks: Array<{ pos: number; center: boolean }> = [
      { pos: snapped.x, center: false },
      { pos: snapped.x + snapped.width / 2, center: true },
      { pos: snapped.x + snapped.width, center: false },
    ];
    for (const check of xChecks) {
      let minY = snapped.y;
      let maxY = snapped.y + snapped.height;
      let matched = false;
      for (const target of targets) {
        const r = target.rect;
        if (check.center) {
          if (Math.abs((r.x + r.width / 2) - check.pos) <= matchEps) {
            matched = true;
            minY = Math.min(minY, r.y);
            maxY = Math.max(maxY, r.y + r.height);
          }
        } else if (!target.centerOnly) {
          if (Math.abs(r.x - check.pos) <= matchEps || Math.abs((r.x + r.width) - check.pos) <= matchEps) {
            matched = true;
            minY = Math.min(minY, r.y);
            maxY = Math.max(maxY, r.y + r.height);
          }
        }
      }
      if (matched) {
        mergeLine(lines, { axis: "vertical", pos: check.pos, start: minY, end: maxY }, matchEps);
      }
    }
  }

  if (!lockY && bestY) {
    const yChecks: Array<{ pos: number; center: boolean }> = [
      { pos: snapped.y, center: false },
      { pos: snapped.y + snapped.height / 2, center: true },
      { pos: snapped.y + snapped.height, center: false },
    ];
    for (const check of yChecks) {
      let minX = snapped.x;
      let maxX = snapped.x + snapped.width;
      let matched = false;
      for (const target of targets) {
        const r = target.rect;
        if (check.center) {
          if (Math.abs((r.y + r.height / 2) - check.pos) <= matchEps) {
            matched = true;
            minX = Math.min(minX, r.x);
            maxX = Math.max(maxX, r.x + r.width);
          }
        } else if (!target.centerOnly) {
          if (Math.abs(r.y - check.pos) <= matchEps || Math.abs((r.y + r.height) - check.pos) <= matchEps) {
            matched = true;
            minX = Math.min(minX, r.x);
            maxX = Math.max(maxX, r.x + r.width);
          }
        }
      }
      if (matched) {
        mergeLine(lines, { axis: "horizontal", pos: check.pos, start: minX, end: maxX }, matchEps);
      }
    }
  }

  // 4. Collect equal-spacing guides matching snapped position.
  const spacings: SpacingGuide[] = [];
  if (!lockX && bestX) {
    const snappedHPeers: GapPeer[] = targets.filter(
      t => !t.centerOnly && t.kind === movingKind && crossOverlap(snapped, t.rect, "horizontal") !== null,
    );
    collectAxisSpacings(snapped, snappedHPeers, "horizontal", minGap, matchEps, spacings);
  }
  if (!lockY && bestY) {
    const snappedVPeers: GapPeer[] = targets.filter(
      t => !t.centerOnly && t.kind === movingKind && crossOverlap(snapped, t.rect, "vertical") !== null,
    );
    collectAxisSpacings(snapped, snappedVPeers, "vertical", minGap, matchEps, spacings);
  }

  return {
    dx,
    dy,
    guides: lines.length > 0 || spacings.length > 0 ? { lines, spacings } : null,
  };
}
