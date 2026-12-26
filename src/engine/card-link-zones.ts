/** Card link geometry. The visible dot stays a 10px handle centered on the edge by React Flow. */

export const LINK_OUTSIDE = 16;
export const LINK_REVEAL = 36;
/** Fraction of an edge length (centered on the anchor dot) that triggers card link-dot hover reveal. */
export const LINK_REVEAL_SPAN_RATIO = 1 / 3;
/** Minimum half-span in screen pixels so the 24x24px dot remains hoverable on very small/zoomed-out cards. */
const LINK_REVEAL_MIN_HALF_SPAN = 12;
/** Screen-space inward depth of a group's 4-quadrant link hotzone so inner card-to-card drags do not snap to the group. */
export const GROUP_LINK_INSIDE = 16;
/** Group dots are shifted outside the frame, in the node's own pixels, so the border stays clickable. */
export const GROUP_HANDLE_OUTSET = 18;
/** Dot center (outset + half of the 10px handle) plus a few pixels of slack. */
const GROUP_DOT_REACH = GROUP_HANDLE_OUTSET + 9;

export type LinkSide = "top" | "right" | "bottom" | "left";

/** Node-local margin. Covers the outside dot and at least 16 screen pixels. */
export function groupZoneOutside(zoom: number) {
  const scale = zoom > 0 ? zoom : 1;
  return Math.max(LINK_OUTSIDE / scale, GROUP_DOT_REACH);
}

/** Same margin in screen pixels, for hit testing against a bounding rect. */
export function groupScreenOutside(zoom: number) {
  const scale = zoom > 0 ? zoom : 1;
  return groupZoneOutside(scale) * scale;
}

const SIDE_ORDER: LinkSide[] = ["top", "right", "bottom", "left"];

/** Nearest edge, with 45° corners. Ties keep the earlier side: top, right, bottom, left. */
export function linkSideAt(x: number, y: number, width: number, height: number, insideLimit = Infinity, outside = LINK_OUTSIDE): LinkSide | null {
  if (width <= 0 || height <= 0 || outside < 0) return null;
  if (x < -outside || y < -outside || x > width + outside || y > height + outside) return null;
  const inside = x >= 0 && y >= 0 && x <= width && y <= height;
  const distance: Record<LinkSide, number> = {
    top: y,
    right: width - x,
    bottom: height - y,
    left: x,
  };
  let best: LinkSide = "top";
  for (const side of SIDE_ORDER) {
    if (distance[side] < distance[best]) best = side;
  }
  if (inside && distance[best] > insideLimit) return null;
  return best;
}

/** Whether a pointer lies within the centered reveal segment along the given edge. */
export function isWithinLinkRevealSpan(
  side: LinkSide,
  x: number,
  y: number,
  width: number,
  height: number,
  ratio = LINK_REVEAL_SPAN_RATIO,
  minHalfSpan = LINK_REVEAL_MIN_HALF_SPAN,
): boolean {
  if (width <= 0 || height <= 0) return false;
  const horizontal = side === "top" || side === "bottom";
  const span = horizontal ? width : height;
  const pos = horizontal ? x : y;
  const center = span / 2;
  const halfSpan = Math.min(center, Math.max(minHalfSpan, (span * ratio) / 2));
  return Math.abs(pos - center) <= halfSpan;
}
