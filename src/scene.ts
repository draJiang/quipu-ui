import { clampCameraCoordinate } from "./engine/camera.js";
import type { BoardEdit, BoardScene } from "./types.js";

/** Commit only a completed gesture. No camera state, transient pointers or DOM
 * objects are saved, and unrelated application fields survive a round trip. */
export function applyBoardEdit(scene: BoardScene, edit: BoardEdit): BoardScene {
  if (edit.type === "move" || edit.type === "clone") {
    const { id, x, y } = edit;
    const card = scene.cards.find(c => c.id === id);
    if (!card || !Number.isFinite(x) || !Number.isFinite(y)) return scene;
    const nextX = clampCameraCoordinate(x);
    const nextY = clampCameraCoordinate(y);
    if (edit.type === "clone") {
      const { newId } = edit;
      if (!newId || scene.cards.some(c => c.id === newId) || scene.groups.some(g => g.id === newId)
        || scene.edges.some(e => e.id === newId)) return scene;
      // A new instance retains the source content, without reassigning its links.
      return { ...scene, cards: [...scene.cards, { ...card, id: newId, x: nextX, y: nextY }] };
    }
    if (card.x === nextX && card.y === nextY) return scene;
    return { ...scene, cards: scene.cards.map(c => c === card ? { ...c, x: nextX, y: nextY } : c) };
  }
  const { edge } = edit;
  if (!edge.id || edge.source === edge.target ||
    !scene.cards.some(c => c.id === edge.source) || !scene.cards.some(c => c.id === edge.target) ||
    scene.edges.some(e => e.id === edge.id || (e.source === edge.source && e.target === edge.target &&
      e.sourceSide === edge.sourceSide && e.targetSide === edge.targetSide))) return scene;
  return { ...scene, edges: [...scene.edges, { ...edge }] };
}
