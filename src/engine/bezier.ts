import { GROUP_HANDLE_OUTSET, type LinkSide } from "./card-link-zones.js";
import type { BezierGeometry, Point, Rect } from "./types.js";

const DEFAULT_CURVATURE = 0.25;

/** Anchor position on a card edge (outset = 0) or a group frame (outset = GROUP_HANDLE_OUTSET). */
export function anchorPointOnRect(rect: Rect, side: LinkSide, outset = 0): Point {
  switch (side) {
    case "top":
      return { x: rect.x + rect.width / 2, y: rect.y - outset };
    case "right":
      return { x: rect.x + rect.width + outset, y: rect.y + rect.height / 2 };
    case "bottom":
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height + outset };
    case "left":
      return { x: rect.x - outset, y: rect.y + rect.height / 2 };
  }
}

export function groupAnchorPoint(rect: Rect, side: LinkSide): Point {
  return anchorPointOnRect(rect, side, GROUP_HANDLE_OUTSET);
}

export function oppositeLinkSide(side: LinkSide): LinkSide {
  switch (side) {
    case "top": return "bottom";
    case "right": return "left";
    case "bottom": return "top";
    case "left": return "right";
  }
}

function controlOffset(distance: number, curvature: number): number {
  return distance >= 0 ? 0.5 * distance : curvature * 25 * Math.sqrt(-distance);
}

function controlPoint(
  pos: LinkSide,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  curvature: number,
): Point {
  switch (pos) {
    case "left":
      return { x: x1 - controlOffset(x1 - x2, curvature), y: y1 };
    case "right":
      return { x: x1 + controlOffset(x2 - x1, curvature), y: y1 };
    case "top":
      return { x: x1, y: y1 - controlOffset(y1 - y2, curvature) };
    case "bottom":
      return { x: x1, y: y1 + controlOffset(y2 - y1, curvature) };
  }
}

/** Matches React Flow's getBezierPath geometry so existing links render identically. */
export function computeBezierEdge(
  source: Point,
  sourceSide: LinkSide,
  target: Point,
  targetSide: LinkSide,
  curvature = DEFAULT_CURVATURE,
): BezierGeometry {
  const c1 = controlPoint(sourceSide, source.x, source.y, target.x, target.y, curvature);
  const c2 = controlPoint(targetSide, target.x, target.y, source.x, source.y, curvature);

  // Midpoint at t = 0.5 on cubic Bezier: 0.125*P0 + 0.375*C1 + 0.375*C2 + 0.125*P3
  const labelX = 0.125 * source.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * target.x;
  const labelY = 0.125 * source.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * target.y;

  // Convex hull of control points is a conservative, fast AABB for spatial indexing.
  const minX = Math.min(source.x, c1.x, c2.x, target.x);
  const minY = Math.min(source.y, c1.y, c2.y, target.y);
  const maxX = Math.max(source.x, c1.x, c2.x, target.x);
  const maxY = Math.max(source.y, c1.y, c2.y, target.y);

  return {
    sx: source.x,
    sy: source.y,
    c1x: c1.x,
    c1y: c1.y,
    c2x: c2.x,
    c2y: c2.y,
    tx: target.x,
    ty: target.y,
    labelX,
    labelY,
    sourceSide,
    targetSide,
    bounds: { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) },
  };
}

function evalCubic(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  const ex = px - projX;
  const ey = py - projY;
  return ex * ex + ey * ey;
}

/** Distance from a world point to the sampled cubic Bezier curve. */
export function distanceToBezier(edge: BezierGeometry, px: number, py: number, steps = 20): number {
  const { sx, sy, c1x, c1y, c2x, c2y, tx, ty } = edge;
  let prevX = sx;
  let prevY = sy;
  let bestSq = Infinity;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = evalCubic(sx, c1x, c2x, tx, t);
    const y = evalCubic(sy, c1y, c2y, ty, t);
    const dSq = pointToSegmentDistSq(px, py, prevX, prevY, x, y);
    if (dSq < bestSq) bestSq = dSq;
    prevX = x;
    prevY = y;
  }
  return Math.sqrt(bestSq);
}

/** Rotation angle in radians matching SpaceBoard's ConnectionArrow orientation. */
export function arrowRotationForSide(side: LinkSide): number {
  switch (side) {
    case "left": return 0;
    case "right": return Math.PI;
    case "top": return Math.PI / 2;
    case "bottom": return -Math.PI / 2;
  }
}
