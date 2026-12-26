import {
  applyShiftAxisLock,
  computeAlignmentSnap,
  computeUnionRect,
  rectInteriorsOverlap,
  type AlignmentGuideState,
  type AlignmentTarget,
} from "./alignment-guides.js";
import { screenToWorld } from "./camera.js";
import type { BoardSceneStore } from "./scene-store.js";
import type { BoardCameraState, Point, Rect } from "./types.js";

export const DRAG_THRESHOLD_PX = 5;

interface DragInput {
  screen: Point;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
}

export interface DragOrigins {
  startWorld: Point;
  origins: ReadonlyMap<string, Point>;
  groupOrigins: ReadonlyMap<string, Rect>;
  altClone: boolean;
}

interface GroupOrigins {
  startWorld: Point;
  originFrame: Rect;
  groupId: string;
  memberOrigins: ReadonlyMap<string, Point>;
  nestedGroupOrigins: ReadonlyMap<string, Rect>;
}

/** Shared by drag previews and final commits. Use the current camera after auto-pan. */
export class DragResolver {
  constructor(
    private readonly store: BoardSceneStore,
    private readonly getVisibleBounds?: () => Rect,
  ) {}

  private collectAlignmentTargets(
    camera: BoardCameraState,
    movingRect: Rect,
    excludeCardIds: ReadonlySet<string>,
    excludeGroupIds: ReadonlySet<string>,
  ): AlignmentTarget[] {
    let cards = this.store.getCards();
    let groups = this.store.getGroups();
    if (this.getVisibleBounds) {
      const bounds = this.getVisibleBounds();
      if (bounds.width <= 0 || bounds.height <= 0) return [];
      const topLeft = screenToWorld(camera, { x: bounds.x, y: bounds.y });
      const bottomRight = screenToWorld(camera, {
        x: bounds.x + bounds.width,
        y: bounds.y + bounds.height,
      });
      const visibleWorld: Rect = {
        x: Math.min(topLeft.x, bottomRight.x),
        y: Math.min(topLeft.y, bottomRight.y),
        width: Math.abs(bottomRight.x - topLeft.x),
        height: Math.abs(bottomRight.y - topLeft.y),
      };
      cards = this.store.queryCardsInWorldRect(visibleWorld);
      groups = this.store.queryGroupsIntersectingWorldRect(visibleWorld);
    }
    const targets: AlignmentTarget[] = [];
    for (const card of cards) {
      if (excludeCardIds.has(card.id)) continue;
      targets.push({
        id: card.id,
        rect: { x: card.x, y: card.y, width: card.width, height: card.height },
        kind: "card",
        centerOnly: false,
      });
    }
    for (const group of groups) {
      if (excludeGroupIds.has(group.id)) continue;
      const groupRect: Rect = { x: group.x, y: group.y, width: group.width, height: group.height };
      targets.push({
        id: group.id,
        rect: groupRect,
        kind: "group",
        centerOnly: rectInteriorsOverlap(movingRect, groupRect),
      });
    }
    return targets;
  }

  resolveCardDragDelta(
    state: DragOrigins,
    input: DragInput,
    camera: BoardCameraState,
    allowSnap: boolean,
  ): { dx: number; dy: number; guides: AlignmentGuideState | null } {
    const world = screenToWorld(camera, input.screen);
    const locked = applyShiftAxisLock(
      world.x - state.startWorld.x,
      world.y - state.startWorld.y,
      input.shiftKey,
    );
    if (!allowSnap || input.metaKey || input.ctrlKey) {
      return { dx: locked.dx, dy: locked.dy, guides: null };
    }
    const movingRects: Rect[] = [];
    for (const [id, origin] of state.origins) {
      const card = this.store.getCard(id);
      if (!card) continue;
      movingRects.push({
        x: origin.x + locked.dx,
        y: origin.y + locked.dy,
        width: card.width,
        height: card.height,
      });
    }
    for (const frame of state.groupOrigins.values()) {
      movingRects.push({
        x: frame.x + locked.dx,
        y: frame.y + locked.dy,
        width: frame.width,
        height: frame.height,
      });
    }
    const movingRect = computeUnionRect(movingRects);
    if (!movingRect) {
      return { dx: locked.dx, dy: locked.dy, guides: null };
    }
    // Alt-clone keeps source card(s) stationary, so they remain valid snap targets.
    const excludeCardIds = state.altClone ? new Set<string>() : new Set<string>(state.origins.keys());
    const excludeGroupIds = new Set<string>(state.groupOrigins.keys());
    const targets = this.collectAlignmentTargets(camera, movingRect, excludeCardIds, excludeGroupIds);
    const snap = computeAlignmentSnap({
      movingRect,
      movingKind: state.groupOrigins.size > 0 ? "group" : "card",
      targets,
      zoom: camera.zoom,
      lockX: locked.lockX,
      lockY: locked.lockY,
    });
    return {
      dx: locked.dx + snap.dx,
      dy: locked.dy + snap.dy,
      guides: snap.guides,
    };
  }

  resolveGroupDragDelta(
    state: GroupOrigins,
    input: DragInput,
    camera: BoardCameraState,
  ): { dx: number; dy: number; guides: AlignmentGuideState | null } {
    const world = screenToWorld(camera, input.screen);
    const locked = applyShiftAxisLock(
      world.x - state.startWorld.x,
      world.y - state.startWorld.y,
      input.shiftKey,
    );
    if (input.metaKey || input.ctrlKey) {
      return { dx: locked.dx, dy: locked.dy, guides: null };
    }
    const movingRect: Rect = {
      x: state.originFrame.x + locked.dx,
      y: state.originFrame.y + locked.dy,
      width: state.originFrame.width,
      height: state.originFrame.height,
    };
    const excludeCardIds = new Set<string>(state.memberOrigins.keys());
    const excludeGroupIds = new Set<string>([state.groupId, ...state.nestedGroupOrigins.keys()]);
    const targets = this.collectAlignmentTargets(camera, movingRect, excludeCardIds, excludeGroupIds);
    const snap = computeAlignmentSnap({
      movingRect,
      movingKind: "group",
      targets,
      zoom: camera.zoom,
      lockX: locked.lockX,
      lockY: locked.lockY,
    });
    return {
      dx: locked.dx + snap.dx,
      dy: locked.dy + snap.dy,
      guides: snap.guides,
    };
  }
}
