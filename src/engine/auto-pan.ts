import type { Point, Rect } from "./types.js";

/** Inner hot-zone thickness before the pointer leaves the visible board. */
export const AUTO_PAN_EDGE_PX = 44;
/** Narrow split panes use a thinner zone so the two edges never meet. */
export const AUTO_PAN_EDGE_RATIO = 0.2;
/** Speed at the inner lip of the hot zone, in screen pixels per second. */
export const AUTO_PAN_MIN_SPEED_PX_S = 120;
/** Speed on the visible edge itself. */
export const AUTO_PAN_EDGE_SPEED_PX_S = 720;
/** Speed once the pointer is well outside the visible board. */
export const AUTO_PAN_MAX_SPEED_PX_S = 1200;
/** Extra pixels past the edge over which speed eases from the edge speed to the max. */
export const AUTO_PAN_EXTRA_RANGE_PX = 120;
/** Clamp a stalled frame so a background tab cannot jump the camera. */
export const AUTO_PAN_MAX_DT_MS = 50;
/** Pointer must keep moving toward the edge by more than this before a hot-zone start arms. */
export const AUTO_PAN_ARM_EPSILON_PX = 4;

export interface AutoPanEdgeArm {
  /** This edge may contribute velocity. */
  armed: boolean;
  /** Screen coordinate on this axis when the gesture started. */
  start: number;
  /** The pointer has left this edge's hot zone at least once. */
  leftZone: boolean;
}

export interface AutoPanArmState {
  left: AutoPanEdgeArm;
  right: AutoPanEdgeArm;
  top: AutoPanEdgeArm;
  bottom: AutoPanEdgeArm;
}

export function autoPanEdgeSize(span: number): number {
  if (!Number.isFinite(span) || span <= 0) return 0;
  return Math.min(AUTO_PAN_EDGE_PX, span * AUTO_PAN_EDGE_RATIO);
}

function edgeArm(start: number, inHotZone: boolean): AutoPanEdgeArm {
  return { armed: !inHotZone, start, leftZone: false };
}

function inStartZone(coord: number, edgeStart: number, edge: number, far: number): boolean {
  return edge > 0 && coord >= edgeStart && coord < edgeStart + edge && coord <= far;
}

function inEndZone(coord: number, edgeEnd: number, edge: number, near: number): boolean {
  return edge > 0 && coord > edgeEnd - edge && coord <= edgeEnd && coord >= near;
}

/** Arm every edge whose gesture start is outside that edge's hot zone. */
export function createAutoPanArmState(startScreen: Point, bounds: Rect): AutoPanArmState {
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;
  const edgeX = autoPanEdgeSize(bounds.width);
  const edgeY = autoPanEdgeSize(bounds.height);
  return {
    left: edgeArm(startScreen.x, inStartZone(startScreen.x, bounds.x, edgeX, right)),
    right: edgeArm(startScreen.x, inEndZone(startScreen.x, right, edgeX, bounds.x)),
    top: edgeArm(startScreen.y, inStartZone(startScreen.y, bounds.y, edgeY, bottom)),
    bottom: edgeArm(startScreen.y, inEndZone(startScreen.y, bottom, edgeY, bounds.y)),
  };
}

function advanceEdge(
  edge: AutoPanEdgeArm,
  toward: number,
  inZone: boolean,
  outside: boolean,
): AutoPanEdgeArm {
  if (edge.armed) return edge;
  if (outside || toward > AUTO_PAN_ARM_EPSILON_PX || (edge.leftZone && inZone)) {
    return { ...edge, armed: true };
  }
  if (!inZone && !edge.leftZone) return { ...edge, leftZone: true };
  return edge;
}

/**
 * A gesture that begins inside a hot zone stays disarmed on that edge until the
 * pointer travels further toward it, leaves the visible board, or exits and re-enters.
 */
export function updateAutoPanArmState(arm: AutoPanArmState, screen: Point, bounds: Rect): AutoPanArmState {
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;
  const edgeX = autoPanEdgeSize(bounds.width);
  const edgeY = autoPanEdgeSize(bounds.height);
  const left = advanceEdge(
    arm.left,
    arm.left.start - screen.x,
    inStartZone(screen.x, bounds.x, edgeX, right),
    screen.x < bounds.x,
  );
  const rightEdge = advanceEdge(
    arm.right,
    screen.x - arm.right.start,
    inEndZone(screen.x, right, edgeX, bounds.x),
    screen.x > right,
  );
  const top = advanceEdge(
    arm.top,
    arm.top.start - screen.y,
    inStartZone(screen.y, bounds.y, edgeY, bottom),
    screen.y < bounds.y,
  );
  const bottomEdge = advanceEdge(
    arm.bottom,
    screen.y - arm.bottom.start,
    inEndZone(screen.y, bottom, edgeY, bounds.y),
    screen.y > bottom,
  );
  if (left === arm.left && rightEdge === arm.right && top === arm.top && bottomEdge === arm.bottom) {
    return arm;
  }
  return { left, right: rightEdge, top, bottom: bottomEdge };
}

export function isPointOutsideBounds(screen: Point, bounds: Rect): boolean {
  return screen.x < bounds.x
    || screen.y < bounds.y
    || screen.x > bounds.x + bounds.width
    || screen.y > bounds.y + bounds.height;
}

function axisSpeed(overshoot: number, edgeSize: number): number {
  if (overshoot <= 0 || edgeSize <= 0) return 0;
  if (overshoot <= edgeSize) {
    const t = overshoot / edgeSize;
    return AUTO_PAN_MIN_SPEED_PX_S
      + (AUTO_PAN_EDGE_SPEED_PX_S - AUTO_PAN_MIN_SPEED_PX_S) * (t * t);
  }
  const extra = Math.min(1, (overshoot - edgeSize) / AUTO_PAN_EXTRA_RANGE_PX);
  return AUTO_PAN_EDGE_SPEED_PX_S
    + (AUTO_PAN_MAX_SPEED_PX_S - AUTO_PAN_EDGE_SPEED_PX_S) * extra;
}

/**
 * Screen-pixel velocity. Negative x moves the camera left so world content on the
 * right enters the viewport and the world point under the cursor grows.
 */
export function computeEdgeAutoPanVelocity(screen: Point, bounds: Rect, arm?: AutoPanArmState): Point {
  if (!Number.isFinite(screen.x) || !Number.isFinite(screen.y)) return { x: 0, y: 0 };
  if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) return { x: 0, y: 0 };
  const edgeX = autoPanEdgeSize(bounds.width);
  const edgeY = autoPanEdgeSize(bounds.height);
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;
  const leftOver = !arm || arm.left.armed ? (bounds.x + edgeX) - screen.x : 0;
  const rightOver = !arm || arm.right.armed ? screen.x - (right - edgeX) : 0;
  const topOver = !arm || arm.top.armed ? (bounds.y + edgeY) - screen.y : 0;
  const bottomOver = !arm || arm.bottom.armed ? screen.y - (bottom - edgeY) : 0;
  return {
    x: axisSpeed(leftOver, edgeX) - axisSpeed(rightOver, edgeX),
    y: axisSpeed(topOver, edgeY) - axisSpeed(bottomOver, edgeY),
  };
}

/** Frame delta in screen pixels. `dtMs` is clamped so a long gap cannot fling the board. */
export function computeEdgeAutoPanDelta(screen: Point, bounds: Rect, dtMs: number, arm?: AutoPanArmState): Point {
  const dt = (Number.isFinite(dtMs) ? Math.min(AUTO_PAN_MAX_DT_MS, Math.max(0, dtMs)) : 0) / 1000;
  if (dt === 0) return { x: 0, y: 0 };
  const velocity = computeEdgeAutoPanVelocity(screen, bounds, arm);
  return { x: velocity.x * dt, y: velocity.y * dt };
}

/**
 * Cut the local viewport where a right sidebar covers the board.
 * `viewport` is canvas-local. `container` and `sidebars` are client rectangles.
 */
export function clipVisibleBounds(viewport: Rect, container: Rect, sidebars: readonly Rect[]): Rect {
  let width = viewport.width;
  const containerRight = container.x + container.width;
  const containerBottom = container.y + container.height;
  for (const sidebar of sidebars) {
    const overlapsX = sidebar.x < containerRight && sidebar.x + sidebar.width > container.x;
    const overlapsY = sidebar.y < containerBottom && sidebar.y + sidebar.height > container.y;
    if (!overlapsX || !overlapsY) continue;
    width = Math.max(0, Math.min(width, sidebar.x - container.x));
  }
  return { x: viewport.x, y: viewport.y, width, height: viewport.height };
}
