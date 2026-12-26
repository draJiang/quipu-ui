import { BoardSceneStore } from "./engine/scene-store.js";
import { StaticSceneRenderer, syncCanvasResolution } from "./engine/static-renderer.js";
import { OverlayRenderer } from "./engine/overlay-renderer.js";
import { boardThemeTokens, type BoardCameraState, type Point, type Size } from "./engine/types.js";
import { screenToWorld } from "./engine/camera.js";
import type { BoardScene, Side, Theme } from "./types.js";

export type LinkStart = { nodeId: string; side: Side };

export function createStore(scene: BoardScene) {
  const store = new BoardSceneStore({
    ...scene,
    cards: scene.cards.map(card => ({
      ...card, kind: card.kind === "custom" ? "external" : card.kind, minWidth: 1, minHeight: 1,
    })),
  });
  // Cards belong to the DOM layer, including when the initial viewport is empty.
  for (const card of scene.cards) store.setLiveOpaque(card.id, true);
  return store;
}

export function linkPreview(store: BoardSceneStore, from: LinkStart, screen: Point, camera: BoardCameraState) {
  const fromPoint = store.getLinkAnchorWorld(from);
  if (!fromPoint) return null;
  const target = store.findLinkDropTarget(screen, camera, from, false);
  return { from, fromPoint, pointerWorld: screenToWorld(camera, screen),
    target: target && !target.isGroup && target.nodeId !== from.nodeId ? target : null };
}

const background = new StaticSceneRenderer();
const overlay = new OverlayRenderer();

export function paint(base: HTMLCanvasElement, top: HTMLCanvasElement, store: BoardSceneStore,
  camera: BoardCameraState, size: Size, theme: Theme) {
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
