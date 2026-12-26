import { BoardSceneStore } from "./engine/scene-store.js";
import { StaticSceneRenderer, syncCanvasResolution } from "./engine/static-renderer.js";
import { OverlayRenderer } from "./engine/overlay-renderer.js";
import {
  boardThemeTokens,
  type BoardCameraState,
  type BoardSceneInput,
  type Point,
  type Size,
} from "./engine/types.js";
import { screenToWorld } from "./engine/camera.js";
import { CARD_MIN_SIZE } from "./scene.js";
import type { BoardScene, Side, Theme } from "./types.js";

export type LinkStart = { nodeId: string; side: Side };

function toStoreInput(scene: BoardScene): BoardSceneInput {
  return {
    ...scene,
    cards: scene.cards.map(card => ({
      ...card,
      kind: card.kind === "custom" ? "external" : card.kind,
      minWidth: CARD_MIN_SIZE,
      minHeight: CARD_MIN_SIZE,
      keepAspectRatio: card.kind === "image",
    })),
  };
}

export function createStore(scene: BoardScene): BoardSceneStore {
  const store = new BoardSceneStore(toStoreInput(scene));
  // Cards belong to the DOM layer, including when the initial viewport is empty.
  for (const card of scene.cards) store.setLiveOpaque(card.id, true);
  return store;
}

export function syncStoreScene(store: BoardSceneStore, scene: BoardScene): void {
  store.setScene(toStoreInput(scene));
  for (const card of scene.cards) store.setLiveOpaque(card.id, true);
}

export function linkPreview(
  store: BoardSceneStore,
  from: LinkStart,
  screen: Point,
  camera: BoardCameraState,
  options?: {
    allowGroups?: boolean;
    reconnectEdgeId?: string;
    movingEnd?: "source" | "target";
  },
) {
  const fromPoint = store.getLinkAnchorWorld(from);
  if (!fromPoint) return null;
  const allowGroups = options?.allowGroups !== false;
  const isReconnect = Boolean(options?.reconnectEdgeId);
  const rawTarget = store.findLinkDropTarget(screen, camera, from, isReconnect);
  const target =
    rawTarget && rawTarget.nodeId !== from.nodeId && (allowGroups || !rawTarget.isGroup)
      ? rawTarget
      : null;
  return {
    from,
    fromPoint,
    pointerWorld: screenToWorld(camera, screen),
    target,
    ...(options?.reconnectEdgeId ? { reconnectEdgeId: options.reconnectEdgeId } : {}),
    ...(options?.movingEnd ? { movingEnd: options.movingEnd } : {}),
  };
}

const background = new StaticSceneRenderer();
const overlay = new OverlayRenderer();

export function paint(
  base: HTMLCanvasElement,
  top: HTMLCanvasElement,
  store: BoardSceneStore,
  camera: BoardCameraState,
  size: Size,
  theme: Theme,
): void {
  if (!size.width || !size.height) return;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const tokens = boardThemeTokens(theme);
  syncCanvasResolution(base, size, dpr);
  syncCanvasResolution(top, size, dpr);
  const a = base.getContext("2d");
  const b = top.getContext("2d");
  if (a && b) {
    background.render(a, store, camera, size, dpr, tokens);
    overlay.render(b, store, camera, size, dpr, tokens);
  }
}
