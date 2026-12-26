import type { BoardCameraState, Point, Rect, Size } from "./types.js";

export const BOARD_MIN_ZOOM = 0.1;
export const BOARD_MAX_ZOOM = 2;
export const BOARD_MAX_COORDINATE = 10_000_000;
export const BOARD_PAN_SCROLL_SPEED = 0.75;
/** Zoom exponent per wheel delta unit (factor = 2^(-deltaY * speed)). Originally 0.01 / 0.002. */
export const BOARD_PINCH_ZOOM_SPEED = 0.0225;
export const BOARD_WHEEL_ZOOM_SPEED = 0.0045;

export function clampZoom(zoom: number, min = BOARD_MIN_ZOOM, max = BOARD_MAX_ZOOM): number {
  if (!Number.isFinite(zoom) || zoom <= 0) return 1;
  return Math.min(max, Math.max(min, zoom));
}

export function clampCameraCoordinate(value: number, max = BOARD_MAX_COORDINATE): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(-max, value));
}

export function clampViewport(camera: BoardCameraState): BoardCameraState {
  const x = clampCameraCoordinate(camera.x);
  const y = clampCameraCoordinate(camera.y);
  const zoom = clampZoom(camera.zoom);
  return x === camera.x && y === camera.y && zoom === camera.zoom ? camera : { x, y, zoom };
}

export function worldToScreen(camera: BoardCameraState, world: Point): Point {
  return {
    x: world.x * camera.zoom + camera.x,
    y: world.y * camera.zoom + camera.y,
  };
}

export function screenToWorld(camera: BoardCameraState, screen: Point): Point {
  return {
    x: (screen.x - camera.x) / camera.zoom,
    y: (screen.y - camera.y) / camera.zoom,
  };
}

export function worldRectToScreen(camera: BoardCameraState, rect: Rect): Rect {
  return {
    x: rect.x * camera.zoom + camera.x,
    y: rect.y * camera.zoom + camera.y,
    width: rect.width * camera.zoom,
    height: rect.height * camera.zoom,
  };
}

export function visibleWorldRect(camera: BoardCameraState, viewport: Size, screenMargin = 0): Rect {
  const x0 = (-screenMargin - camera.x) / camera.zoom;
  const y0 = (-screenMargin - camera.y) / camera.zoom;
  const x1 = (viewport.width + screenMargin - camera.x) / camera.zoom;
  const y1 = (viewport.height + screenMargin - camera.y) / camera.zoom;
  return {
    x: x0,
    y: y0,
    width: Math.max(0, x1 - x0),
    height: Math.max(0, y1 - y0),
  };
}

export function panByScreenDelta(camera: BoardCameraState, dx: number, dy: number): BoardCameraState {
  if (dx === 0 && dy === 0) return camera;
  const x = clampCameraCoordinate(camera.x + dx);
  const y = clampCameraCoordinate(camera.y + dy);
  return x === camera.x && y === camera.y ? camera : { x, y, zoom: camera.zoom };
}

/** Zoom about a fixed screen anchor point so the world point under the cursor stays stationary. */
export function zoomAtScreenPoint(
  camera: BoardCameraState,
  anchor: Point,
  targetZoom: number,
): BoardCameraState {
  const nextZoom = clampZoom(targetZoom);
  if (nextZoom === camera.zoom) return camera;
  const worldX = (anchor.x - camera.x) / camera.zoom;
  const worldY = (anchor.y - camera.y) / camera.zoom;
  return {
    x: clampCameraCoordinate(anchor.x - worldX * nextZoom),
    y: clampCameraCoordinate(anchor.y - worldY * nextZoom),
    zoom: nextZoom,
  };
}

export interface WheelCameraInput {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  anchor: Point;
}

/** Apply macOS trackpad pan / pinch wheel deltas in pure math (matching d3-zoom feel). */
export function applyWheelCamera(camera: BoardCameraState, input: WheelCameraInput): BoardCameraState {
  const lineScale = input.deltaMode === 1 ? 20 : input.deltaMode === 2 ? 400 : 1;
  const dx = input.deltaX * lineScale;
  const dy = input.deltaY * lineScale;

  if (input.ctrlKey || input.metaKey) {
    // Trackpad pinch on macOS WKWebView arrives as ctrlKey wheel with small deltaY (~1-15).
    const factor = Math.pow(2, -dy * (input.ctrlKey ? BOARD_PINCH_ZOOM_SPEED : BOARD_WHEEL_ZOOM_SPEED));
    return zoomAtScreenPoint(camera, input.anchor, camera.zoom * factor);
  }

  const panX = input.shiftKey && dx === 0 ? -dy : -dx;
  const panY = input.shiftKey && dx === 0 ? 0 : -dy;
  return panByScreenDelta(camera, panX * BOARD_PAN_SCROLL_SPEED, panY * BOARD_PAN_SCROLL_SPEED);
}

export interface ViewportInsets {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

/** Fit a world bounding box into the viewport using explicit pixel insets, capped at maxZoom. */
export function fitWorldBoundsWithInsets(
  bounds: Rect | null,
  viewport: Size,
  insets: ViewportInsets = {},
  maxZoom = 1,
): BoardCameraState {
  if (!bounds || viewport.width <= 0 || viewport.height <= 0 || bounds.width <= 0 || bounds.height <= 0) {
    return { x: 0, y: 0, zoom: 1 };
  }
  const left = Math.max(0, insets.left ?? 48);
  const right = Math.max(0, insets.right ?? 48);
  const top = Math.max(0, insets.top ?? 48);
  const bottom = Math.max(0, insets.bottom ?? 48);
  const usableW = Math.max(120, viewport.width - left - right);
  const usableH = Math.max(120, viewport.height - top - bottom);
  const zoom = clampZoom(Math.min(usableW / bounds.width, usableH / bounds.height, maxZoom));
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  const viewCenterX = left + usableW / 2;
  const viewCenterY = top + usableH / 2;
  return {
    x: clampCameraCoordinate(viewCenterX - cx * zoom),
    y: clampCameraCoordinate(viewCenterY - cy * zoom),
    zoom,
  };
}

/** Fit a world bounding box into the viewport with padding, capped at maxZoom. */
export function fitWorldBounds(
  bounds: Rect | null,
  viewport: Size,
  padding = 0.15,
  maxZoom = 1,
): BoardCameraState {
  if (!bounds || viewport.width <= 0 || viewport.height <= 0 || bounds.width <= 0 || bounds.height <= 0) {
    return { x: 0, y: 0, zoom: 1 };
  }
  const usableW = Math.max(1, viewport.width * (1 - padding * 2));
  const usableH = Math.max(1, viewport.height * (1 - padding * 2));
  const zoom = clampZoom(Math.min(usableW / bounds.width, usableH / bounds.height, maxZoom));
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  return {
    x: clampCameraCoordinate(viewport.width / 2 - cx * zoom),
    y: clampCameraCoordinate(viewport.height / 2 - cy * zoom),
    zoom,
  };
}

/**
 * Reveal a world rectangle inside the viewport without moving the camera if it
 * is already fully visible within `margin` screen pixels.
 */
export function revealWorldRect(
  camera: BoardCameraState,
  rect: Rect,
  viewport: Size,
  margin = 32,
  visibleBounds?: Rect,
): BoardCameraState {
  if (viewport.width <= 0 || viewport.height <= 0) return camera;
  const bounds: Rect =
    visibleBounds && visibleBounds.width > 0 && visibleBounds.height > 0
      ? visibleBounds
      : { x: 0, y: 0, width: viewport.width, height: viewport.height };
  const screen = worldRectToScreen(camera, rect);
  const fullyVisible =
    screen.x >= bounds.x + margin
    && screen.y >= bounds.y + margin
    && screen.x + screen.width <= bounds.x + bounds.width - margin
    && screen.y + screen.height <= bounds.y + bounds.height - margin;
  if (fullyVisible) return camera;
  const zoom = clampZoom(camera.zoom);
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  return {
    x: clampCameraCoordinate(bounds.x + bounds.width / 2 - cx * zoom),
    y: clampCameraCoordinate(bounds.y + bounds.height / 2 - cy * zoom),
    zoom,
  };
}

/**
 * Center a world rectangle inside the viewport, keeping the current zoom unless
 * the rectangle exceeds the usable viewport minus `margin` screen pixels.
 */
export function centerWorldRect(
  camera: BoardCameraState,
  rect: Rect,
  viewport: Size,
  margin = 32,
  visibleBounds?: Rect,
): BoardCameraState {
  if (viewport.width <= 0 || viewport.height <= 0) return camera;
  const bounds: Rect =
    visibleBounds && visibleBounds.width > 0 && visibleBounds.height > 0
      ? visibleBounds
      : { x: 0, y: 0, width: viewport.width, height: viewport.height };
  let zoom = clampZoom(camera.zoom);
  const usableW = Math.max(40, bounds.width - margin * 2);
  const usableH = Math.max(40, bounds.height - margin * 2);
  if (rect.width * zoom > usableW || rect.height * zoom > usableH) {
    zoom = clampZoom(
      Math.min(zoom, usableW / Math.max(1, rect.width), usableH / Math.max(1, rect.height)),
    );
  }
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  return {
    x: clampCameraCoordinate(bounds.x + bounds.width / 2 - cx * zoom),
    y: clampCameraCoordinate(bounds.y + bounds.height / 2 - cy * zoom),
    zoom,
  };
}

/**
 * Quarter-octave zoom bucket (ported from quiet-md `render.rs::bucket`):
 * lets cached card tiles scale smoothly during pinch and only re-bake at 2^(k/4) boundaries.
 */
export function zoomBucket(zoom: number): number {
  const safe = Math.max(0.05, Number.isFinite(zoom) ? zoom : 1);
  return 2 ** (Math.floor(Math.log2(safe) * 4) / 4);
}
