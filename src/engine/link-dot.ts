import type { LinkSide } from "./card-link-zones.js";
import { worldToScreen } from "./camera.js";
import type { HitTarget } from "./scene-store.js";
import { edgeStroke, traceRoundedRect } from "./static-renderer.js";
import type {
  BezierGeometry,
  BoardCameraState,
  BoardEdgeItem,
  BoardThemeTokens,
  LinkArrow,
  LinkEnd,
  Point,
  ResizeHandle,
} from "./types.js";

export const LINK_DOT_RADIUS = 5;
export const EDGE_ENDPOINT_RADIUS = 5;
export const EDGE_ENDPOINT_HOVER_RADIUS = 6;

export const LINK_ARROWS = ["target", "source", "both", "none"] as const;
export const LINK_LABEL_LIMIT = 200;
export const GROUP_NAME_LIMIT = 80;

export function linkArrow(value: unknown): LinkArrow {
  return value === "source" || value === "both" || value === "none" ? value : "target";
}

export function nextLinkArrow(arrow: LinkArrow): LinkArrow {
  return LINK_ARROWS[(LINK_ARROWS.indexOf(arrow) + 1) % LINK_ARROWS.length]!;
}

/** Plain single-line connection label. Control characters and leading/trailing whitespace are stripped. */
export function cleanLinkLabel(value: string): string {
  return Array.from(value.replace(/[\u0000-\u001F\u007F]/g, "").trim()).slice(0, LINK_LABEL_LIMIT).join("");
}

/** Plain single-line group name. Control characters and leading/trailing whitespace are stripped. */
export function cleanGroupName(value: string): string {
  return Array.from(value.replace(/[\u0000-\u001F\u007F]/g, "").trim()).slice(0, GROUP_NAME_LIMIT).join("");
}

export interface HoveredLinkAnchor {
  nodeId: string;
  side: LinkSide;
  isGroup: boolean;
}

export interface LinkDotStoreLike {
  getEdge(id: string): BoardEdgeItem | undefined;
  getEdgeGeometry(edge: BoardEdgeItem): BezierGeometry | null;
  getLinkAnchorWorld(end: LinkEnd): Point | null;
}

export interface HoverStoreLike {
  hitTestPoint(screenPt: Point, camera: BoardCameraState): HitTarget;
  findLinkHoverAt(screenPt: Point, camera: BoardCameraState): HoveredLinkAnchor | null;
}

export interface PointerHoverState {
  hit: HitTarget;
  linkHover: HoveredLinkAnchor | null;
  cardId: string | null;
  groupId: string | null;
  cursor: string;
}

export function cursorForResizeHandle(handle: ResizeHandle): string {
  switch (handle) {
    case "n":
    case "s":
      return "ns-resize";
    case "e":
    case "w":
      return "ew-resize";
    case "nw":
    case "se":
      return "nwse-resize";
    case "ne":
    case "sw":
      return "nesw-resize";
  }
}

/**
 * Resolve hover target, single hovered link dot, and cursor for a pointer position.
 * Matches Readspace's centered 1/3 side reveal span for cards and exterior border hotzone for groups.
 */
export function resolvePointerHover(
  store: HoverStoreLike,
  screen: Point,
  camera: BoardCameraState,
  options?: {
    spaceHeld?: boolean;
    allowLinkHover?: boolean;
    allowResize?: boolean;
    allowGroupHover?: boolean;
    allowEdgeSelect?: boolean;
    allowMove?: boolean;
  },
): PointerHoverState {
  if (options?.spaceHeld) {
    return {
      hit: { kind: "canvas" },
      linkHover: null,
      cardId: null,
      groupId: null,
      cursor: "grab",
    };
  }
  const allowLinkHover = options?.allowLinkHover !== false;
  const allowResize = options?.allowResize !== false;
  const allowGroupHover = options?.allowGroupHover !== false;
  const allowEdgeSelect = options?.allowEdgeSelect !== false;
  const allowMove = options?.allowMove !== false;

  const hit = store.hitTestPoint(screen, camera);
  const rawLinkHover = allowLinkHover ? store.findLinkHoverAt(screen, camera) : null;
  const linkHover = rawLinkHover && (allowGroupHover || !rawLinkHover.isGroup) ? rawLinkHover : null;

  const cardId = hit.kind === "card"
    ? hit.cardId
    : linkHover && !linkHover.isGroup
      ? linkHover.nodeId
      : null;
  const groupId = !allowGroupHover
    ? null
    : hit.kind === "group-title" || hit.kind === "group-resize"
      ? hit.groupId
      : linkHover && linkHover.isGroup
        ? linkHover.nodeId
        : null;

  let cursor = "default";
  switch (hit.kind) {
    case "card-resize":
      cursor = allowResize ? cursorForResizeHandle(hit.handle) : "default";
      break;
    case "group-resize":
      cursor = allowResize && allowGroupHover ? cursorForResizeHandle(hit.handle) : "default";
      break;
    case "link-dot":
      cursor = allowLinkHover && (allowGroupHover || !hit.isGroup) ? "crosshair" : "default";
      break;
    case "edge-reconnect":
      cursor = allowEdgeSelect && allowLinkHover ? "crosshair" : "default";
      break;
    case "card":
      cursor = allowMove ? "grab" : "pointer";
      break;
    case "group-title":
      cursor = allowMove && allowGroupHover ? "grab" : "default";
      break;
    case "edge":
      cursor = allowEdgeSelect ? "pointer" : "default";
      break;
    case "canvas":
      cursor = "default";
      break;
  }

  return { hit, linkHover, cardId, groupId, cursor };
}

export function drawAnchorDot(
  ctx: CanvasRenderingContext2D,
  pt: Point,
  radius: number,
  fill: string,
  stroke: string,
  lineWidth = 2,
  shape: "circle" | "square" = "circle",
): void {
  ctx.save();
  if (shape === "square") {
    traceRoundedRect(ctx, pt.x - radius, pt.y - radius, radius * 2, radius * 2, 2);
  } else {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
  }
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = stroke;
  ctx.stroke();
  ctx.restore();
}

export function drawTargetHalo(ctx: CanvasRenderingContext2D, pt: Point, color: string): void {
  ctx.save();
  ctx.globalAlpha = 0.22;
  ctx.beginPath();
  ctx.arc(pt.x, pt.y, 11, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

/**
 * Draw circular reconnect handles at both endpoints of every selected edge.
 * Returns true when `hoveredLink` coincides with one of the drawn endpoint handles
 * so callers can avoid drawing a duplicate hover link dot on top.
 */
export function drawSelectedEdgeEndpointHandles(
  ctx: CanvasRenderingContext2D,
  store: LinkDotStoreLike,
  camera: BoardCameraState,
  theme: BoardThemeTokens,
  selectedEdgeIds: ReadonlySet<string>,
  hoveredLink: HoveredLinkAnchor | null,
): boolean {
  let hoveredMatchesSelectedEnd = false;
  if (selectedEdgeIds.size === 0) return false;

  for (const edgeId of selectedEdgeIds) {
    const edge = store.getEdge(edgeId);
    if (!edge) continue;
    const geom = store.getEdgeGeometry(edge);
    if (!geom) continue;
    const color = edgeStroke(edge, theme, true);
    const ends: Array<{ pt: Point; hovered: boolean }> = [
      {
        pt: worldToScreen(camera, { x: geom.sx, y: geom.sy }),
        hovered: Boolean(
          hoveredLink
          && hoveredLink.nodeId === edge.source
          && hoveredLink.side === edge.sourceSide,
        ),
      },
      {
        pt: worldToScreen(camera, { x: geom.tx, y: geom.ty }),
        hovered: Boolean(
          hoveredLink
          && hoveredLink.nodeId === edge.target
          && hoveredLink.side === edge.targetSide,
        ),
      },
    ];
    for (const end of ends) {
      if (end.hovered) {
        hoveredMatchesSelectedEnd = true;
        drawTargetHalo(ctx, end.pt, color);
        drawAnchorDot(ctx, end.pt, EDGE_ENDPOINT_HOVER_RADIUS, theme.handleFill, color, 2, "circle");
      } else {
        drawAnchorDot(ctx, end.pt, EDGE_ENDPOINT_RADIUS, theme.handleFill, color, 1.5, "circle");
      }
    }
  }
  return hoveredMatchesSelectedEnd;
}

/** Draw the single hovered link anchor dot on the closest card or group side. */
export function drawHoveredLinkDot(
  ctx: CanvasRenderingContext2D,
  store: LinkDotStoreLike,
  camera: BoardCameraState,
  theme: BoardThemeTokens,
  hoveredLink: HoveredLinkAnchor | null,
  suppressed = false,
): void {
  if (!hoveredLink || suppressed) return;
  const anchorWorld = store.getLinkAnchorWorld({
    nodeId: hoveredLink.nodeId,
    side: hoveredLink.side,
  });
  if (!anchorWorld) return;
  const pt = worldToScreen(camera, anchorWorld);
  drawAnchorDot(ctx, pt, LINK_DOT_RADIUS, theme.selection, theme.handleFill, 2, "circle");
}
