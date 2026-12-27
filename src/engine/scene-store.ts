import { collectNestedGroups, isGroupAbove } from "./board-group-geometry.js";
import {
  GROUP_HANDLE_OUTSET,
  GROUP_LINK_INSIDE,
  LINK_OUTSIDE,
  LINK_REVEAL,
  groupScreenOutside,
  isWithinLinkRevealSpan,
  linkSideAt,
  type LinkSide,
} from "./card-link-zones.js";
import type { AlignmentGuideState } from "./alignment-guides.js";
import {
  anchorPointOnRect,
  computeBezierEdge,
  distanceToBezier,
  groupAnchorPoint,
} from "./bezier.js";
import { clampCameraCoordinate, screenToWorld, visibleWorldRect, worldToScreen } from "./camera.js";
import { SpatialGrid, pointInRect, rectContains, rectsIntersect, type SpatialEntry } from "./spatial-grid.js";
import type {
  BezierGeometry,
  BoardCameraState,
  BoardCardItem,
  BoardEdgeItem,
  BoardGroupItem,
  BoardSceneInput,
  LinkEnd,
  Point,
  Rect,
  ResizeHandle,
  Size,
} from "./types.js";

export const RESIZE_HANDLE_HIT_PX = 10;
export const CARD_EDGE_RESIZE_HIT_PX = 6;
/** Half-size of the square screen-space hit box around a link anchor dot (24x24px total). */
export const LINK_DOT_HIT_PX = 12;
export const EDGE_HIT_PX = 10;
export const EDGE_RECONNECT_HIT_PX = 8;
export const GROUP_BORDER_HIT_PX = 8;
export const GROUP_TITLE_HEIGHT_PX = 24;

export type HitTarget =
  | { kind: "card-resize"; cardId: string; handle: ResizeHandle }
  | { kind: "edge-reconnect"; edgeId: string; end: "source" | "target"; fixed: LinkEnd }
  | { kind: "link-dot"; nodeId: string; side: LinkSide; isGroup: boolean }
  | { kind: "card"; cardId: string }
  | { kind: "edge"; edgeId: string }
  | { kind: "group-title"; groupId: string }
  | { kind: "group-resize"; groupId: string; handle: ResizeHandle }
  | { kind: "canvas" };

export interface BoardChromeSnapshot {
  version: number;
  activeCardId: string | null;
  selectedCardIds: ReadonlySet<string>;
  selectedEdgeIds: ReadonlySet<string>;
  /** Every group highlighted by the current marquee or click selection. */
  selectedGroupIds: ReadonlySet<string>;
  /** The only selected group, so single-group chrome keeps its previous shape. */
  selectedGroupId: string | null;
  hoveredCardId: string | null;
  hoveredGroupId: string | null;
  hoveredLink: { nodeId: string; side: LinkSide; isGroup: boolean } | null;
}

export interface BoardLinkPreview {
  from: LinkEnd;
  fromPoint: Point;
  pointerWorld: Point;
  target: (LinkEnd & { isGroup: boolean; point: Point }) | null;
  reconnectEdgeId?: string;
  movingEnd?: "source" | "target";
}

export interface BoardCloneGhost {
  sourceId: string;
  card: BoardCardItem;
}

export interface BoardOverlayState {
  marqueeScreen: Rect | null;
  linkPreview: BoardLinkPreview | null;
  gesturing: boolean;
  cloneGhosts: readonly BoardCloneGhost[] | null;
  embedTargetCardId: string | null;
  alignmentGuides: AlignmentGuideState | null;
}

/**
 * Pure TypeScript scene store modeled after quiet-md `Scene` + `ChromeView`:
 *
 * - `contentNonce` increments ONLY on structural/content/size edits (never on pan/zoom/translation).
 * - `changeNonce` increments on any geometry change including pure translations (`translateCards`).
 * - Scene listeners (Canvas rAF loop) and Chrome listeners (React UI shell) are strictly separated
 *   so pan, zoom, and card drags trigger ZERO React renders (`chrome_quiet`).
 */
export class BoardSceneStore {
  private cards: BoardCardItem[] = [];
  private cardById = new Map<string, number>();
  private groups: BoardGroupItem[] = [];
  private groupById = new Map<string, number>();
  private edges: BoardEdgeItem[] = [];
  private edgeById = new Map<string, number>();
  private edgeGeom = new Map<string, { nonce: number; geom: BezierGeometry }>();

  private cardGrid = new SpatialGrid();
  private groupGrid = new SpatialGrid();

  private _contentNonce = 1;
  private _changeNonce = 1;

  /** Cards currently translated in-flight without altering content identity. */
  private translatedIds = new Set<string>();
  /** Cards currently opaque and owned by Layer 3 live DOM (Layer 1 skips drawing them). */
  private liveOpaqueIds = new Set<string>();
  /** Cards temporarily hidden while being hovered as a compact Mention chip over a Note target. */
  private dragHiddenIds = new Set<string>();

  private activeCardId: string | null = null;
  private selectedCardIds = new Set<string>();
  private selectedEdgeIds = new Set<string>();
  private selectedGroupIds = new Set<string>();
  private hoveredCardId: string | null = null;
  private hoveredGroupId: string | null = null;
  private hoveredLink: { nodeId: string; side: LinkSide; isGroup: boolean } | null = null;
  /** Group whose canvas label is hidden while the inline rename field is open. */
  private editingGroupId: string | null = null;
  /** Edge whose canvas label pill is hidden while the inline label editor is open. */
  private editingEdgeId: string | null = null;

  private chromeVersion = 1;
  private chromeSnapshot: BoardChromeSnapshot;

  private overlay: BoardOverlayState = {
    marqueeScreen: null,
    linkPreview: null,
    gesturing: false,
    cloneGhosts: null,
    embedTargetCardId: null,
    alignmentGuides: null,
  };

  private staticListeners = new Set<() => void>();
  private overlayListeners = new Set<() => void>();
  private chromeListeners = new Set<() => void>();

  constructor(initial?: BoardSceneInput) {
    this.chromeSnapshot = this.buildChromeSnapshot();
    if (initial) this.setScene(initial);
  }

  get contentNonce(): number {
    return this._contentNonce;
  }

  get changeNonce(): number {
    return this._changeNonce;
  }

  getCards(): readonly BoardCardItem[] {
    return this.cards;
  }

  getGroups(): readonly BoardGroupItem[] {
    return this.groups;
  }

  getEdges(): readonly BoardEdgeItem[] {
    return this.edges;
  }

  getCard(id: string): BoardCardItem | undefined {
    const idx = this.cardById.get(id);
    return idx === undefined ? undefined : this.cards[idx];
  }

  getGroup(id: string): BoardGroupItem | undefined {
    const idx = this.groupById.get(id);
    return idx === undefined ? undefined : this.groups[idx];
  }

  getEdge(id: string): BoardEdgeItem | undefined {
    const idx = this.edgeById.get(id);
    return idx === undefined ? undefined : this.edges[idx];
  }

  isTranslated(cardId: string): boolean {
    return this.translatedIds.has(cardId);
  }

  isLiveOpaque(cardId: string): boolean {
    return this.liveOpaqueIds.has(cardId);
  }

  private readonly dropScales = new Map<string, number>();

  dropScale(id: string): number {
    return this.dropScales.get(id) ?? 1;
  }

  setDropScale(id: string, scale: number): void {
    if (scale === 1) this.dropScales.delete(id);
    else this.dropScales.set(id, scale);
    this.emitStatic();
    this.emitOverlay();
  }

  isDragHidden(cardId: string): boolean {
    return this.dragHiddenIds.has(cardId);
  }

  setDragHiddenCards(ids: Iterable<string>): void {
    const next = new Set<string>();
    for (const id of ids) next.add(id);
    if (
      next.size === this.dragHiddenIds.size
      && [...next].every(id => this.dragHiddenIds.has(id))
    ) {
      return;
    }
    this.dragHiddenIds = next;
    this.emitStatic();
    this.emitOverlay();
  }

  setLiveOpaque(cardId: string, opaque: boolean): void {
    const has = this.liveOpaqueIds.has(cardId);
    if (has === opaque) return;
    if (opaque) this.liveOpaqueIds.add(cardId);
    else this.liveOpaqueIds.delete(cardId);
    this.emitStatic();
    this.emitOverlay();
  }

  getOverlay(): BoardOverlayState {
    return this.overlay;
  }

  /** Live hovered link dot (updated without rebuilding React Chrome snapshots). */
  getHoveredLink(): { nodeId: string; side: LinkSide; isGroup: boolean } | null {
    return this.hoveredLink;
  }

  getChromeSnapshot(): BoardChromeSnapshot {
    return this.chromeSnapshot;
  }

  getEditingGroupId(): string | null {
    return this.editingGroupId;
  }

  /** Hide this group's overlay label while its name is being edited. */
  setEditingGroup(groupId: string | null): void {
    if (this.editingGroupId === groupId) return;
    this.editingGroupId = groupId;
    this.emitOverlay();
  }

  getEditingEdgeId(): string | null {
    return this.editingEdgeId;
  }

  /** Hide this edge's canvas label pill while the inline editor is open. */
  setEditingEdge(edgeId: string | null): void {
    if (this.editingEdgeId === edgeId) return;
    this.editingEdgeId = edgeId;
    this.emitStatic();
    this.emitOverlay();
  }

  subscribeStatic(listener: () => void): () => void {
    this.staticListeners.add(listener);
    return () => {
      this.staticListeners.delete(listener);
    };
  }

  subscribeOverlay(listener: () => void): () => void {
    this.overlayListeners.add(listener);
    return () => {
      this.overlayListeners.delete(listener);
    };
  }

  subscribeChrome(listener: () => void): () => void {
    this.chromeListeners.add(listener);
    return () => {
      this.chromeListeners.delete(listener);
    };
  }

  private emitStatic(): void {
    for (const listener of this.staticListeners) listener();
  }

  private emitOverlay(): void {
    for (const listener of this.overlayListeners) listener();
  }

  private emitChrome(): void {
    this.chromeVersion += 1;
    this.chromeSnapshot = this.buildChromeSnapshot();
    for (const listener of this.chromeListeners) listener();
  }

  private buildChromeSnapshot(): BoardChromeSnapshot {
    return {
      version: this.chromeVersion,
      activeCardId: this.activeCardId,
      selectedCardIds: new Set(this.selectedCardIds),
      selectedEdgeIds: new Set(this.selectedEdgeIds),
      selectedGroupIds: new Set(this.selectedGroupIds),
      selectedGroupId: this.soleSelectedGroupId(),
      hoveredCardId: this.hoveredCardId,
      hoveredGroupId: this.hoveredGroupId,
      hoveredLink: this.hoveredLink ? { ...this.hoveredLink } : null,
    };
  }

  /** Replace scene data from persisted domain Space. */
  setScene(input: BoardSceneInput): void {
    this.cards = input.cards.map((card, index) => ({ ...card, zIndex: card.zIndex ?? index }));
    this.cardById.clear();
    for (let i = 0; i < this.cards.length; i++) {
      this.cardById.set(this.cards[i]!.id, i);
    }

    this.groups = input.groups.map(group => ({ ...group }));
    this.groupById.clear();
    for (let i = 0; i < this.groups.length; i++) {
      this.groupById.set(this.groups[i]!.id, i);
    }

    let selectedEdgeChromeChanged = false;
    if (this.selectedEdgeIds.size > 0) {
      const nextEdgeById = new Map(input.edges.map(edge => [edge.id, edge]));
      for (const id of this.selectedEdgeIds) {
        const prevIndex = this.edgeById.get(id);
        const prev = prevIndex === undefined ? undefined : this.edges[prevIndex];
        const next = nextEdgeById.get(id);
        if (!prev || !next) continue;
        if (prev.arrow !== next.arrow || prev.color !== next.color || (prev.label ?? "") !== (next.label ?? "")) {
          selectedEdgeChromeChanged = true;
          break;
        }
      }
    }

    this.edges = input.edges.map(edge => ({ ...edge }));
    this.edgeById.clear();
    for (let i = 0; i < this.edges.length; i++) {
      this.edgeById.set(this.edges[i]!.id, i);
    }

    this.translatedIds.clear();
    this.edgeGeom.clear();
    this._contentNonce += 1;
    this._changeNonce += 1;

    // Prune stale selection / hover / active / liveOpaque references.
    for (const id of [...this.liveOpaqueIds]) {
      if (!this.cardById.has(id)) this.liveOpaqueIds.delete(id);
    }
    for (const id of [...this.dragHiddenIds]) {
      if (!this.cardById.has(id)) this.dragHiddenIds.delete(id);
    }
    let chromeChanged = selectedEdgeChromeChanged;
    if (this.activeCardId && !this.cardById.has(this.activeCardId)) {
      this.activeCardId = null;
      chromeChanged = true;
    }
    for (const id of [...this.selectedCardIds]) {
      if (!this.cardById.has(id)) {
        this.selectedCardIds.delete(id);
        chromeChanged = true;
      }
    }
    for (const id of [...this.selectedEdgeIds]) {
      if (!this.edgeById.has(id)) {
        this.selectedEdgeIds.delete(id);
        chromeChanged = true;
      }
    }
    for (const id of [...this.selectedGroupIds]) {
      if (!this.groupById.has(id)) {
        this.selectedGroupIds.delete(id);
        chromeChanged = true;
      }
    }
    if (this.hoveredCardId && !this.cardById.has(this.hoveredCardId)) {
      this.hoveredCardId = null;
      chromeChanged = true;
    }
    if (this.hoveredGroupId && !this.groupById.has(this.hoveredGroupId)) {
      this.hoveredGroupId = null;
      chromeChanged = true;
    }
    if (this.editingGroupId && !this.groupById.has(this.editingGroupId)) {
      this.editingGroupId = null;
    }
    if (this.editingEdgeId && !this.edgeById.has(this.editingEdgeId)) {
      this.editingEdgeId = null;
    }
    if (
      this.hoveredLink
      && !this.cardById.has(this.hoveredLink.nodeId)
      && !this.groupById.has(this.hoveredLink.nodeId)
    ) {
      this.hoveredLink = null;
      chromeChanged = true;
    }

    this.emitStatic();
    this.emitOverlay();
    if (chromeChanged) this.emitChrome();
  }

  /**
   * Translation-only fast path (ported from quiet-md `Scene::translate_element`):
   * updates x/y in place without incrementing `contentNonce` or firing Chrome listeners.
   */
  translateCards(positions: ReadonlyMap<string, Point>): boolean {
    let moved = false;
    for (const [id, pos] of positions) {
      const idx = this.cardById.get(id);
      if (idx === undefined) continue;
      const card = this.cards[idx]!;
      if (card.x === pos.x && card.y === pos.y) continue;
      card.x = pos.x;
      card.y = pos.y;
      this.translatedIds.add(id);
      moved = true;
    }
    if (!moved) return false;
    this._changeNonce += 1;
    this.emitStatic();
    this.emitOverlay();
    return true;
  }

  /**
   * Move selected cards and group frames together.
   * One `changeNonce` tick, no Chrome listeners — the same fast path as `translateCards`.
   */
  translateSelection(cardPositions: ReadonlyMap<string, Point>, groupFrames: ReadonlyMap<string, Rect>): boolean {
    let moved = false;
    for (const [id, pos] of cardPositions) {
      const idx = this.cardById.get(id);
      if (idx === undefined) continue;
      const card = this.cards[idx]!;
      if (card.x === pos.x && card.y === pos.y) continue;
      card.x = pos.x;
      card.y = pos.y;
      this.translatedIds.add(id);
      moved = true;
    }
    for (const [id, frame] of groupFrames) {
      const idx = this.groupById.get(id);
      if (idx === undefined) continue;
      const group = this.groups[idx]!;
      if (
        group.x === frame.x
        && group.y === frame.y
        && group.width === frame.width
        && group.height === frame.height
      ) {
        continue;
      }
      group.x = frame.x;
      group.y = frame.y;
      group.width = frame.width;
      group.height = frame.height;
      moved = true;
    }
    if (!moved) return false;
    this._changeNonce += 1;
    this.emitStatic();
    this.emitOverlay();
    return true;
  }

  /** Resize a card in place during an active resize gesture. */
  setCardRect(cardId: string, rect: Rect): boolean {
    const idx = this.cardById.get(cardId);
    if (idx === undefined) return false;
    const card = this.cards[idx]!;
    if (card.x === rect.x && card.y === rect.y && card.width === rect.width && card.height === rect.height) {
      return false;
    }
    card.x = rect.x;
    card.y = rect.y;
    card.width = rect.width;
    card.height = rect.height;
    this._contentNonce += 1;
    this._changeNonce += 1;
    this.emitStatic();
    this.emitOverlay();
    return true;
  }

  /** Groups whose rectangles sit fully inside this one, including nested descendants. */
  getNestedGroups(groupId: string): BoardGroupItem[] {
    return collectNestedGroups(this.groups, groupId);
  }

  /** True when the card is a member of this group or of a group nested inside it. */
  cardBelongsToGroup(cardId: string, groupId: string): boolean {
    const group = this.getGroup(groupId);
    if (!group) return false;
    if (group.nodeIds.includes(cardId)) return true;
    return this.getNestedGroups(groupId).some(child => child.nodeIds.includes(cardId));
  }

  /** Translate a group, nested groups, and members together without notifying Chrome. */
  translateGroup(
    groupId: string,
    frame: Rect,
    memberPositions: ReadonlyMap<string, Point>,
    nestedFrames?: ReadonlyMap<string, Rect>,
  ): boolean {
    const idx = this.groupById.get(groupId);
    if (idx === undefined) return false;
    const group = this.groups[idx]!;
    let moved = false;
    if (group.x !== frame.x || group.y !== frame.y || group.width !== frame.width || group.height !== frame.height) {
      group.x = frame.x;
      group.y = frame.y;
      group.width = frame.width;
      group.height = frame.height;
      moved = true;
    }
    if (nestedFrames) {
      for (const [id, nested] of nestedFrames) {
        if (id === groupId) continue;
        const nestedIdx = this.groupById.get(id);
        if (nestedIdx === undefined) continue;
        const child = this.groups[nestedIdx]!;
        if (child.x === nested.x && child.y === nested.y && child.width === nested.width && child.height === nested.height) {
          continue;
        }
        child.x = nested.x;
        child.y = nested.y;
        child.width = nested.width;
        child.height = nested.height;
        moved = true;
      }
    }
    for (const [id, pos] of memberPositions) {
      const cIdx = this.cardById.get(id);
      if (cIdx === undefined) continue;
      const card = this.cards[cIdx]!;
      if (card.x !== pos.x || card.y !== pos.y) {
        card.x = pos.x;
        card.y = pos.y;
        this.translatedIds.add(id);
        moved = true;
      }
    }
    if (!moved) return false;
    this._changeNonce += 1;
    this.emitStatic();
    this.emitOverlay();
    return true;
  }

  setGroupFrame(groupId: string, frame: Rect): boolean {
    const idx = this.groupById.get(groupId);
    if (idx === undefined) return false;
    const group = this.groups[idx]!;
    if (group.x === frame.x && group.y === frame.y && group.width === frame.width && group.height === frame.height) {
      return false;
    }
    group.x = frame.x;
    group.y = frame.y;
    group.width = frame.width;
    group.height = frame.height;
    this._changeNonce += 1;
    this.emitStatic();
    this.emitOverlay();
    return true;
  }

  /** Optimistically update an existing edge's endpoints in place so drop never flickers back. */
  reconnectEdge(edgeId: string, source: LinkEnd, target: LinkEnd): boolean {
    const idx = this.edgeById.get(edgeId);
    if (idx === undefined) return false;
    const edge = this.edges[idx]!;
    if (
      edge.source === source.nodeId
      && edge.target === target.nodeId
      && edge.sourceSide === source.side
      && edge.targetSide === target.side
    ) {
      return false;
    }
    edge.source = source.nodeId;
    edge.target = target.nodeId;
    edge.sourceSide = source.side;
    edge.targetSide = target.side;
    this.edgeGeom.delete(edgeId);
    this._changeNonce += 1;
    this.emitStatic();
    this.emitOverlay();
    return true;
  }

  setActiveCard(cardId: string | null): void {
    const next = cardId && this.cardById.has(cardId) ? cardId : null;
    if (this.activeCardId === next) return;
    this.activeCardId = next;
    this.emitOverlay();
    this.emitChrome();
  }

  setSelectedCards(ids: Iterable<string>): void {
    const next = new Set<string>();
    for (const id of ids) {
      if (this.cardById.has(id)) next.add(id);
    }
    const same = this.sameIdSet(next, this.selectedCardIds);
    if (same && (!next.size || (this.selectedGroupIds.size === 0 && !this.selectedEdgeIds.size))) return;
    const clearedStaticSelection =
      next.size > 0 && (this.selectedEdgeIds.size > 0 || this.selectedGroupIds.size > 0);
    this.selectedCardIds = next;
    if (next.size) {
      this.selectedGroupIds.clear();
      this.selectedEdgeIds.clear();
    }
    if (clearedStaticSelection) this.emitStatic();
    this.emitOverlay();
    this.emitChrome();
  }

  setSelectedEdges(ids: Iterable<string>): void {
    const next = new Set<string>();
    for (const id of ids) {
      if (this.edgeById.has(id)) next.add(id);
    }
    const same = this.sameIdSet(next, this.selectedEdgeIds);
    if (same && (!next.size || (this.selectedCardIds.size === 0 && this.selectedGroupIds.size === 0))) return;
    this.selectedEdgeIds = next;
    if (next.size) {
      this.selectedCardIds.clear();
      this.selectedGroupIds.clear();
      this.activeCardId = null;
    }
    this.emitStatic();
    this.emitOverlay();
    this.emitChrome();
  }

  setSelectedGroup(groupId: string | null): void {
    const next = groupId && this.groupById.has(groupId) ? groupId : null;
    if (!next) {
      if (this.selectedGroupIds.size === 0) return;
      this.selectedGroupIds.clear();
      this.emitStatic();
      this.emitOverlay();
      this.emitChrome();
      return;
    }
    if (
      this.selectedGroupIds.size === 1
      && this.selectedGroupIds.has(next)
      && this.selectedCardIds.size === 0
      && this.selectedEdgeIds.size === 0
      && !this.activeCardId
    ) {
      return;
    }
    this.selectedGroupIds = new Set([next]);
    this.selectedCardIds.clear();
    this.selectedEdgeIds.clear();
    this.activeCardId = null;
    this.emitStatic();
    this.emitOverlay();
    this.emitChrome();
  }

  /**
   * Box selection keeps cards and groups together.
   * Edges and the active card are cleared so the marquee owns the selection.
   */
  setMarqueeSelection(cardIds: Iterable<string>, groupIds: Iterable<string>): void {
    const nextCards = new Set<string>();
    for (const id of cardIds) {
      if (this.cardById.has(id)) nextCards.add(id);
    }
    const nextGroups = new Set<string>();
    for (const id of groupIds) {
      if (this.groupById.has(id)) nextGroups.add(id);
    }
    const sameCards = this.sameIdSet(nextCards, this.selectedCardIds);
    const sameGroups = this.sameIdSet(nextGroups, this.selectedGroupIds);
    if (sameCards && sameGroups && this.selectedEdgeIds.size === 0 && this.activeCardId === null) return;
    const staticChange = !sameGroups || this.selectedEdgeIds.size > 0;
    this.selectedCardIds = nextCards;
    this.selectedGroupIds = nextGroups;
    this.selectedEdgeIds.clear();
    this.activeCardId = null;
    if (staticChange) this.emitStatic();
    this.emitOverlay();
    this.emitChrome();
  }

  clearSelection(): void {
    const changed =
      this.selectedCardIds.size > 0
      || this.selectedEdgeIds.size > 0
      || this.selectedGroupIds.size > 0
      || this.activeCardId !== null;
    if (!changed) return;
    const edgeOrGroup = this.selectedEdgeIds.size > 0 || this.selectedGroupIds.size > 0;
    this.selectedCardIds.clear();
    this.selectedEdgeIds.clear();
    this.selectedGroupIds.clear();
    this.activeCardId = null;
    if (edgeOrGroup) this.emitStatic();
    this.emitOverlay();
    this.emitChrome();
  }

  setHover(
    cardId: string | null,
    groupId: string | null,
    link: { nodeId: string; side: LinkSide; isGroup: boolean } | null,
  ): void {
    const linkSame =
      this.hoveredLink?.nodeId === link?.nodeId
      && this.hoveredLink?.side === link?.side
      && this.hoveredLink?.isGroup === link?.isGroup;
    const chromeChanged = this.hoveredCardId !== cardId || this.hoveredGroupId !== groupId;
    if (!chromeChanged && linkSame) return;
    this.hoveredCardId = cardId;
    this.hoveredGroupId = groupId;
    this.hoveredLink = link;
    this.emitOverlay();
    if (chromeChanged) this.emitChrome();
  }

  setOverlay(patch: Partial<BoardOverlayState>): void {
    const next: BoardOverlayState = { ...this.overlay, ...patch };
    if (
      next.marqueeScreen === this.overlay.marqueeScreen
      && next.linkPreview === this.overlay.linkPreview
      && next.gesturing === this.overlay.gesturing
      && next.cloneGhosts === this.overlay.cloneGhosts
      && next.embedTargetCardId === this.overlay.embedTargetCardId
      && next.alignmentGuides === this.overlay.alignmentGuides
    ) {
      return;
    }
    const prevReconnect = this.overlay.linkPreview?.reconnectEdgeId ?? null;
    const nextReconnect = next.linkPreview?.reconnectEdgeId ?? null;
    this.overlay = next;
    if (prevReconnect !== nextReconnect) this.emitStatic();
    this.emitOverlay();
  }

  /** Total world bounding box of all cards and groups (for Fit Canvas). */
  getContentBounds(): Rect | null {
    if (!this.cards.length && !this.groups.length) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const card of this.cards) {
      if (card.x < minX) minX = card.x;
      if (card.y < minY) minY = card.y;
      if (card.x + card.width > maxX) maxX = card.x + card.width;
      if (card.y + card.height > maxY) maxY = card.y + card.height;
    }
    for (const group of this.groups) {
      if (group.x < minX) minX = group.x;
      if (group.y < minY) minY = group.y;
      if (group.x + group.width > maxX) maxX = group.x + group.width;
      if (group.y + group.height > maxY) maxY = group.y + group.height;
    }
    if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null;
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  /** Resolve anchor world point for either a card or a group. */
  getLinkAnchorWorld(end: LinkEnd): Point | null {
    const card = this.getCard(end.nodeId);
    if (card) return anchorPointOnRect(card, end.side, 0);
    const group = this.getGroup(end.nodeId);
    if (group) return groupAnchorPoint(group, end.side);
    return null;
  }

  /** Cached cubic Bezier geometry for a persisted edge, recomputed lazily when changeNonce moves. */
  getEdgeGeometry(edge: BoardEdgeItem): BezierGeometry | null {
    const cached = this.edgeGeom.get(edge.id);
    if (cached && cached.nonce === this._changeNonce) return cached.geom;
    const source = this.getLinkAnchorWorld({ nodeId: edge.source, side: edge.sourceSide });
    const target = this.getLinkAnchorWorld({ nodeId: edge.target, side: edge.targetSide });
    if (!source || !target) return null;
    const geom = computeBezierEdge(source, edge.sourceSide, target, edge.targetSide);
    this.edgeGeom.set(edge.id, { nonce: this._changeNonce, geom });
    return geom;
  }

  private *cardSpatialEntries(): Iterable<SpatialEntry> {
    for (let i = 0; i < this.cards.length; i++) {
      const c = this.cards[i]!;
      yield { index: i, x0: c.x, y0: c.y, x1: c.x + c.width, y1: c.y + c.height };
    }
  }

  private *groupSpatialEntries(): Iterable<SpatialEntry> {
    for (let i = 0; i < this.groups.length; i++) {
      const g = this.groups[i]!;
      const pad = GROUP_HANDLE_OUTSET + 12;
      yield { index: i, x0: g.x - pad, y0: g.y - pad - 28, x1: g.x + g.width + pad, y1: g.y + g.height + pad };
    }
  }

  /** Cards intersecting the visible world rectangle (ordered back-to-front). */
  queryVisibleCards(camera: BoardCameraState, viewport: Size, screenMargin = 0): BoardCardItem[] {
    const vis = visibleWorldRect(camera, viewport, screenMargin);
    const candidates = this.cardGrid.queryRect(this._changeNonce, this.cards.length, vis, () =>
      this.cardSpatialEntries(),
    );
    const out: BoardCardItem[] = [];
    if (candidates) {
      for (const idx of candidates) {
        const card = this.cards[idx]!;
        if (rectsIntersect(card, vis)) out.push(card);
      }
    } else {
      for (const card of this.cards) {
        if (rectsIntersect(card, vis)) out.push(card);
      }
    }
    return out;
  }

  /** Groups intersecting the visible world rectangle (including title & link dots). */
  queryVisibleGroups(camera: BoardCameraState, viewport: Size, screenMargin = 0): BoardGroupItem[] {
    const vis = visibleWorldRect(camera, viewport, screenMargin);
    const pad = (GROUP_HANDLE_OUTSET + 28) / Math.max(camera.zoom, 0.1);
    const paddedVis: Rect = {
      x: vis.x - pad,
      y: vis.y - pad,
      width: vis.width + pad * 2,
      height: vis.height + pad * 2,
    };
    const candidates = this.groupGrid.queryRect(this._changeNonce, this.groups.length, paddedVis, () =>
      this.groupSpatialEntries(),
    );
    const out: BoardGroupItem[] = [];
    if (candidates) {
      for (const idx of candidates) {
        const group = this.groups[idx]!;
        if (rectsIntersect(group, paddedVis)) out.push(group);
      }
    } else {
      for (const group of this.groups) {
        if (rectsIntersect(group, paddedVis)) out.push(group);
      }
    }
    return out;
  }

  /** Cards partially intersecting a world marquee rectangle (SelectionMode.Partial). */
  queryCardsInWorldRect(rect: Rect): BoardCardItem[] {
    const candidates = this.cardGrid.queryRect(this._changeNonce, this.cards.length, rect, () =>
      this.cardSpatialEntries(),
    );
    const out: BoardCardItem[] = [];
    if (candidates) {
      for (const idx of candidates) {
        const card = this.cards[idx]!;
        if (rectsIntersect(card, rect)) out.push(card);
      }
    } else {
      for (const card of this.cards) {
        if (rectsIntersect(card, rect)) out.push(card);
      }
    }
    return out;
  }

  /**
   * Groups a marquee should select: only when the marquee fully encloses the
   * group frame, so dragging a selection box across a group border to pick
   * cards inside does not accidentally select the group itself.
   */
  queryGroupsInWorldRect(rect: Rect): BoardGroupItem[] {
    const out: BoardGroupItem[] = [];
    for (const group of this.groups) {
      if (rectContains(rect, group)) out.push(group);
    }
    return out;
  }

  /** Groups whose frames intersect a world rectangle (used for alignment guide targets). */
  queryGroupsIntersectingWorldRect(rect: Rect): BoardGroupItem[] {
    const candidates = this.groupGrid.queryRect(this._changeNonce, this.groups.length, rect, () =>
      this.groupSpatialEntries(),
    );
    const out: BoardGroupItem[] = [];
    if (candidates) {
      for (const idx of candidates) {
        const group = this.groups[idx]!;
        if (rectsIntersect(group, rect)) out.push(group);
      }
    } else {
      for (const group of this.groups) {
        if (rectsIntersect(group, rect)) out.push(group);
      }
    }
    return out;
  }

  /** Link reveal dot under a screen pointer (cards take priority over groups; closer/inside card wins). */
  findLinkHoverAt(
    screenPt: Point,
    camera: BoardCameraState,
  ): { nodeId: string; side: LinkSide; isGroup: boolean } | null {
    const world = screenToWorld(camera, screenPt);
    const cardPad = LINK_OUTSIDE / Math.max(camera.zoom, 0.1);
    const cardCandidates = this.cardGrid.queryPoint(
      this._changeNonce,
      this.cards.length,
      world.x,
      world.y,
      cardPad,
      () => this.cardSpatialEntries(),
    );
    const cardIndices = cardCandidates ?? this.cards.map((_, i) => i);
    let bestCard: { nodeId: string; side: LinkSide; isGroup: false } | null = null;
    let bestCardDist = Infinity;
    let bestCardIdx = -1;
    let blockedByCardCenter = false;
    for (let k = cardIndices.length - 1; k >= 0; k--) {
      const idx = cardIndices[k]!;
      const card = this.cards[idx]!;
      const w = card.width * camera.zoom;
      const h = card.height * camera.zoom;
      const localX = (world.x - card.x) * camera.zoom;
      const localY = (world.y - card.y) * camera.zoom;
      const inside = localX >= 0 && localX <= w && localY >= 0 && localY <= h;
      const dist = inside ? 0 : Math.hypot(Math.max(0, -localX, localX - w), Math.max(0, -localY, localY - h));
      const rawSide = linkSideAt(localX, localY, w, h, LINK_REVEAL, LINK_OUTSIDE);
      const side = rawSide && isWithinLinkRevealSpan(rawSide, localX, localY, w, h) ? rawSide : null;
      const better = dist < bestCardDist - 0.5 || (Math.abs(dist - bestCardDist) <= 0.5 && idx > bestCardIdx);
      if (!better) continue;
      if (side) {
        bestCard = { nodeId: card.id, side, isGroup: false };
        bestCardDist = dist;
        bestCardIdx = idx;
        blockedByCardCenter = false;
      } else if (inside) {
        // Pointer is inside a higher card's center: block underlying cards/groups.
        bestCard = null;
        bestCardDist = 0;
        bestCardIdx = idx;
        blockedByCardCenter = true;
      }
    }
    if (bestCard) return bestCard;
    if (blockedByCardCenter) return null;

    const groupOutScreen = groupScreenOutside(camera.zoom);
    const groupPad = groupOutScreen / Math.max(camera.zoom, 0.1);
    const groupCandidates = this.groupGrid.queryPoint(
      this._changeNonce,
      this.groups.length,
      world.x,
      world.y,
      groupPad,
      () => this.groupSpatialEntries(),
    );
    const groupIndices = groupCandidates ?? this.groups.map((_, i) => i);
    let bestGroup: { nodeId: string; side: LinkSide; isGroup: true } | null = null;
    let bestGroupDist = Infinity;
    let bestGroupIdx = -1;
    for (let k = groupIndices.length - 1; k >= 0; k--) {
      const idx = groupIndices[k]!;
      const group = this.groups[idx]!;
      const w = group.width * camera.zoom;
      const h = group.height * camera.zoom;
      const localX = (world.x - group.x) * camera.zoom;
      const localY = (world.y - group.y) * camera.zoom;
      const side = linkSideAt(localX, localY, w, h, GROUP_LINK_INSIDE, groupOutScreen);
      if (!side) continue;
      const inside = localX >= 0 && localX <= w && localY >= 0 && localY <= h;
      const dist = inside ? 0 : Math.hypot(Math.max(0, -localX, localX - w), Math.max(0, -localY, localY - h));
      if (!this.groupBeats(idx, dist, bestGroupIdx, bestGroupDist)) continue;
      bestGroup = { nodeId: group.id, side, isGroup: true };
      bestGroupDist = dist;
      bestGroupIdx = idx;
    }

    return bestGroup;
  }

  /**
   * 4-zone drop target while dragging a new link or reconnecting an existing edge.
   * Cards inside a group take precedence over the surrounding group frame, and a card
   * containing (or closer to) the pointer takes precedence over a higher-z neighbor's
   * outside margin. Falls back to handle-midpoint snap within connection radius.
   */
  findLinkDropTarget(
    screenPt: Point,
    camera: BoardCameraState,
    from: LinkEnd,
    isReconnect: boolean,
  ): (LinkEnd & { isGroup: boolean; point: Point }) | null {
    const world = screenToWorld(camera, screenPt);
    const zoom = Math.max(camera.zoom, 0.1);
    const handleSnapScreen = Math.min(28, Math.max(20, 20 * camera.zoom));
    const cardPad = Math.max(LINK_OUTSIDE, handleSnapScreen) / zoom;
    const cardCandidates = this.cardGrid.queryPoint(
      this._changeNonce,
      this.cards.length,
      world.x,
      world.y,
      cardPad,
      () => this.cardSpatialEntries(),
    );
    const cardIndices = cardCandidates ?? this.cards.map((_, i) => i);

    let bestCard: (LinkEnd & { isGroup: false; point: Point }) | null = null;
    let bestCardDist = Infinity;
    let bestCardIdx = -1;
    let blockedByCard = false;

    for (let k = cardIndices.length - 1; k >= 0; k--) {
      const idx = cardIndices[k]!;
      const card = this.cards[idx]!;
      const w = card.width * camera.zoom;
      const h = card.height * camera.zoom;
      const localX = (world.x - card.x) * camera.zoom;
      const localY = (world.y - card.y) * camera.zoom;
      const side = linkSideAt(localX, localY, w, h, Infinity, LINK_OUTSIDE);
      if (!side) continue;
      const inside = localX >= 0 && localX <= w && localY >= 0 && localY <= h;
      const dist = inside ? 0 : Math.hypot(Math.max(0, -localX, localX - w), Math.max(0, -localY, localY - h));
      const better = dist < bestCardDist - 0.5 || (Math.abs(dist - bestCardDist) <= 0.5 && idx > bestCardIdx);
      if (!better) continue;
      if (card.id === from.nodeId) {
        if (isReconnect && side !== from.side) {
          bestCard = { nodeId: card.id, side, isGroup: false, point: anchorPointOnRect(card, side, 0) };
          bestCardDist = dist;
          bestCardIdx = idx;
          blockedByCard = false;
        } else if (inside) {
          // Inside self-card (or blocked same side) covers targets behind it.
          bestCard = null;
          bestCardDist = 0;
          bestCardIdx = idx;
          blockedByCard = true;
        }
        continue;
      }
      bestCard = { nodeId: card.id, side, isGroup: false, point: anchorPointOnRect(card, side, 0) };
      bestCardDist = dist;
      bestCardIdx = idx;
      blockedByCard = false;
    }
    if (bestCard) return bestCard;
    if (blockedByCard) return null;

    // Handle-midpoint snap fallback for cards (covers dropping just outside a side's midpoint).
    const snapSqLimit = handleSnapScreen * handleSnapScreen;
    let snapCard: (LinkEnd & { isGroup: false; point: Point }) | null = null;
    let snapCardDistSq = snapSqLimit;
    for (let k = cardIndices.length - 1; k >= 0; k--) {
      const card = this.cards[cardIndices[k]!]!;
      if (card.id === from.nodeId && !isReconnect) continue;
      for (const side of LINK_SIDES) {
        if (card.id === from.nodeId && side === from.side) continue;
        const anchor = anchorPointOnRect(card, side, 0);
        const anchorScreen = worldToScreen(camera, anchor);
        const dx = anchorScreen.x - screenPt.x;
        const dy = anchorScreen.y - screenPt.y;
        const distSq = dx * dx + dy * dy;
        if (distSq <= snapCardDistSq) {
          snapCardDistSq = distSq;
          snapCard = { nodeId: card.id, side, isGroup: false, point: anchor };
        }
      }
    }
    if (snapCard) return snapCard;

    const groupOutScreen = groupScreenOutside(camera.zoom);
    const groupPad = Math.max(groupOutScreen, handleSnapScreen) / zoom;
    const groupCandidates = this.groupGrid.queryPoint(
      this._changeNonce,
      this.groups.length,
      world.x,
      world.y,
      groupPad,
      () => this.groupSpatialEntries(),
    );
    const groupIndices = groupCandidates ?? this.groups.map((_, i) => i);

    let bestGroup: (LinkEnd & { isGroup: true; point: Point }) | null = null;
    let bestGroupDist = Infinity;
    let bestGroupIdx = -1;
    let blockedByGroup = false;

    for (let k = groupIndices.length - 1; k >= 0; k--) {
      const idx = groupIndices[k]!;
      const group = this.groups[idx]!;
      const w = group.width * camera.zoom;
      const h = group.height * camera.zoom;
      const localX = (world.x - group.x) * camera.zoom;
      const localY = (world.y - group.y) * camera.zoom;
      const side = linkSideAt(localX, localY, w, h, GROUP_LINK_INSIDE, groupOutScreen);
      if (!side) continue;
      const inside = localX >= 0 && localX <= w && localY >= 0 && localY <= h;
      const dist = inside ? 0 : Math.hypot(Math.max(0, -localX, localX - w), Math.max(0, -localY, localY - h));
      if (!this.groupBeats(idx, dist, bestGroupIdx, bestGroupDist)) continue;
      if (group.id === from.nodeId) {
        if (isReconnect && side !== from.side) {
          bestGroup = { nodeId: group.id, side, isGroup: true, point: groupAnchorPoint(group, side) };
          bestGroupDist = dist;
          bestGroupIdx = idx;
          blockedByGroup = false;
        } else if (inside) {
          bestGroup = null;
          bestGroupDist = 0;
          bestGroupIdx = idx;
          blockedByGroup = true;
        }
        continue;
      }
      bestGroup = { nodeId: group.id, side, isGroup: true, point: groupAnchorPoint(group, side) };
      bestGroupDist = dist;
      bestGroupIdx = idx;
      blockedByGroup = false;
    }
    if (bestGroup) return bestGroup;
    if (blockedByGroup) return null;

    let snapGroup: (LinkEnd & { isGroup: true; point: Point }) | null = null;
    let snapGroupDistSq = snapSqLimit;
    for (let k = groupIndices.length - 1; k >= 0; k--) {
      const group = this.groups[groupIndices[k]!]!;
      if (group.id === from.nodeId && !isReconnect) continue;
      for (const side of LINK_SIDES) {
        if (group.id === from.nodeId && side === from.side) continue;
        const anchor = groupAnchorPoint(group, side);
        const anchorScreen = worldToScreen(camera, anchor);
        const dx = anchorScreen.x - screenPt.x;
        const dy = anchorScreen.y - screenPt.y;
        const distSq = dx * dx + dy * dy;
        if (distSq <= snapGroupDistSq) {
          snapGroupDistSq = distSq;
          snapGroup = { nodeId: group.id, side, isGroup: true, point: anchor };
        }
      }
    }
    return snapGroup;
  }

  /**
   * Complete O(1) mathematical hit-test replacing WebKit's 16,000-node DOM traversal.
   * Priority:
   *   1. Selected edge reconnect endpoints
   *   2. Visible link anchor dots (cards & groups — ALWAYS takes precedence over card border resize)
   *   3. Selected / active card 4 corners + full 4 edges resize
   *   3b. Selected edge curve and Note pill (Layer 2, above cards)
   *   3c. Visible non-empty group title text (Layer 2, above cards; measured glyphs plus a 4px pad, not the menu tail)
   *   4. Topmost card body
   *   5. Unselected edge reconnect zones
   *   6. Unselected edges (cubic Bezier distance)
   *   7. Group title strip (including the trailing menu tail) / group border & corners
   *   8. Empty canvas
   */
  hitTestPoint(screenPt: Point, camera: BoardCameraState): HitTarget {
    const world = screenToWorld(camera, screenPt);

    // 1. Selected edge reconnect endpoints (direct anchor hit or outward ConnectionEnd zone).
    for (const edge of this.edges) {
      if (!this.selectedEdgeIds.has(edge.id)) continue;
      const geom = this.getEdgeGeometry(edge);
      if (!geom) continue;
      const hitEnd = hitEdgeReconnectEnd(screenPt, world, geom, camera, true);
      if (hitEnd === "source") {
        return {
          kind: "edge-reconnect",
          edgeId: edge.id,
          end: "source",
          fixed: { nodeId: edge.target, side: edge.targetSide },
        };
      }
      if (hitEnd === "target") {
        return {
          kind: "edge-reconnect",
          edgeId: edge.id,
          end: "target",
          fixed: { nodeId: edge.source, side: edge.sourceSide },
        };
      }
    }

    // 2. Link anchor dot directly under pointer (takes priority over card border resize).
    // Uses box-distance (`Math.max(|dx|, |dy|) <= LINK_DOT_HIT_PX`) to match the 24x24px
    // `linkDotShield` hit element in screen space so the corners of the shield never disagree
    // with `hitTestPoint` and flicker the cursor between `crosshair` and `grab`/`default`.
    const linkCandidate = this.findLinkHoverAt(screenPt, camera);
    if (linkCandidate) {
      const anchorWorld = this.getLinkAnchorWorld({ nodeId: linkCandidate.nodeId, side: linkCandidate.side });
      if (anchorWorld) {
        const anchorScreen = worldToScreen(camera, anchorWorld);
        if (
          Math.max(Math.abs(screenPt.x - anchorScreen.x), Math.abs(screenPt.y - anchorScreen.y))
          <= LINK_DOT_HIT_PX
        ) {
          return { kind: "link-dot", ...linkCandidate };
        }
      }
    }

    // 3. Selected or active card 4 corners + full 4 edges resize (outside link-dot radius).
    if (this.selectedCardIds.size > 0 || this.activeCardId !== null) {
      for (let i = this.cards.length - 1; i >= 0; i--) {
        const card = this.cards[i]!;
        if (!this.selectedCardIds.has(card.id) && this.activeCardId !== card.id) continue;
        const handle = hitCardResizeHandle(screenPt, card, camera);
        if (handle) return { kind: "card-resize", cardId: card.id, handle };
      }
    }

    // Selected edges paint on Layer 2, above cold cards and live DOM cards.
    // Their curve and Note pill win over the card underneath. Unselected edges stay below.
    const elevatedEdge = this.hitSelectedEdgeBody(world, camera);
    if (elevatedEdge) return elevatedEdge;

    // 3c. Painted group titles sit on Layer 2, above cards. Only the visible
    // glyphs (plus the 4px pad) steal the click. The trailing menu tail stays
    // in step 7 so a card under that tail still receives the pointer.
    const labelScale = groupLabelScale(camera.zoom);
    const titleAbove = groupTitleHitHeight(labelScale, camera.zoom);
    const groupPadWorld = Math.max(
      GROUP_BORDER_HIT_PX,
      titleAbove + 4,
      80 + GROUP_MENU_GAP_PX + GROUP_MENU_BUTTON_PX + 8,
    ) / camera.zoom;
    const groupCandidates = this.groupGrid.queryPoint(
      this._changeNonce,
      this.groups.length,
      world.x,
      world.y,
      groupPadWorld,
      () => this.groupSpatialEntries(),
    );
    const groupIndices = groupCandidates ?? this.groups.map((_, i) => i);
    const groupOrder = this.groupsFrontToBack(groupIndices);
    for (const groupIndex of groupOrder) {
      const group = this.groups[groupIndex]!;
      if (!group.name) continue;
      const topLeft = worldToScreen(camera, { x: group.x, y: group.y });
      const metrics = measureGroupLabelScreenMetrics(group.name, group.width, camera.zoom);
      if (pointInGroupTitleBand(screenPt, topLeft, metrics.endOffsetScreen + 4, titleAbove)) {
        return { kind: "group-title", groupId: group.id };
      }
    }

    // 4. Cards top-to-bottom via lazy SpatialGrid.
    const cardCandidates = this.cardGrid.queryPoint(
      this._changeNonce,
      this.cards.length,
      world.x,
      world.y,
      0,
      () => this.cardSpatialEntries(),
    );
    const cardIndices = cardCandidates ?? this.cards.map((_, i) => i);
    for (let k = cardIndices.length - 1; k >= 0; k--) {
      const card = this.cards[cardIndices[k]!]!;
      if (pointInRect(world.x, world.y, card, 0)) {
        return { kind: "card", cardId: card.id };
      }
    }

    // 5. Unselected edge reconnect zones (outward ConnectionEnd circles, matching SpaceBoard).
    for (let i = this.edges.length - 1; i >= 0; i--) {
      const edge = this.edges[i]!;
      const geom = this.getEdgeGeometry(edge);
      if (!geom) continue;
      const hitEnd = hitEdgeReconnectEnd(screenPt, world, geom, camera, false);
      if (hitEnd === "source") {
        return {
          kind: "edge-reconnect",
          edgeId: edge.id,
          end: "source",
          fixed: { nodeId: edge.target, side: edge.targetSide },
        };
      }
      if (hitEnd === "target") {
        return {
          kind: "edge-reconnect",
          edgeId: edge.id,
          end: "target",
          fixed: { nodeId: edge.source, side: edge.sourceSide },
        };
      }
    }

    // 6. Unselected edges. A wrapped Note pill can sit outside the curve's hit
    // slop, so the pill is tested before the Bezier distance.
    const edgePadWorld = EDGE_HIT_PX / camera.zoom;
    for (let i = this.edges.length - 1; i >= 0; i--) {
      const edge = this.edges[i]!;
      const geom = this.getEdgeGeometry(edge);
      if (!geom) continue;
      if (edge.label && !this.selectedEdgeIds.has(edge.id)) {
        const pill = edgeNotePillRect(edge.label, { x: geom.labelX, y: geom.labelY }, camera.zoom);
        if (pill && pointInRect(world.x, world.y, pill, 0)) {
          return { kind: "edge", edgeId: edge.id };
        }
      }
      if (!pointInRect(world.x, world.y, geom.bounds, edgePadWorld)) continue;
      if (distanceToBezier(geom, world.x, world.y) <= edgePadWorld) {
        return { kind: "edge", edgeId: edge.id };
      }
    }

    // 7. Groups (title strip, including the ⋯ tail, then 8-way border/corners).
    // The spatial query above is padded so the menu tail still resolves to a group
    // when no card is covering it.
    for (const groupIndex of groupOrder) {
      const group = this.groups[groupIndex]!;
      const topLeft = worldToScreen(camera, { x: group.x, y: group.y });
      const metrics = measureGroupLabelScreenMetrics(group.name, group.width, camera.zoom);
      const titleW = Math.max(
        80,
        metrics.endOffsetScreen + GROUP_MENU_GAP_PX + GROUP_MENU_BUTTON_PX + 8,
      );
      if (pointInGroupTitleBand(screenPt, topLeft, titleW, titleAbove)) {
        return { kind: "group-title", groupId: group.id };
      }
      const border = hitGroupBorderHandle(screenPt, group, camera);
      if (border) return { kind: "group-resize", groupId: group.id, handle: border };
    }

    return { kind: "canvas" };
  }

  /**
   * True when `screenPt` is an open canvas drop point (not over any card body).
   * Group borders/titles, connection edges, and exterior handle zones do not
   * block placing a card on the board.
   */
  isBlankAt(screenPt: Point, camera: BoardCameraState): boolean {
    const world = screenToWorld(camera, screenPt);
    return this.hitTestCardExcluding(world) === null;
  }

  /** Find the topmost card at `worldPt`, optionally ignoring cards in `excludeIds`. */
  hitTestCardExcluding(worldPt: Point, excludeIds?: ReadonlySet<string>): BoardCardItem | null {
    const candidates = this.cardGrid.queryPoint(
      this._changeNonce,
      this.cards.length,
      worldPt.x,
      worldPt.y,
      0,
      () => this.cardSpatialEntries(),
    );
    const indices = candidates ?? this.cards.map((_, i) => i);
    for (let k = indices.length - 1; k >= 0; k--) {
      const card = this.cards[indices[k]!]!;
      if (excludeIds?.has(card.id)) continue;
      if (pointInRect(worldPt.x, worldPt.y, card, 0)) {
        return card;
      }
    }
    return null;
  }

  private soleSelectedGroupId(): string | null {
    if (this.selectedGroupIds.size !== 1) return null;
    return this.selectedGroupIds.values().next().value ?? null;
  }

  private sameIdSet(next: ReadonlySet<string>, current: ReadonlySet<string>): boolean {
    if (next.size !== current.size) return false;
    for (const id of next) {
      if (!current.has(id)) return false;
    }
    return true;
  }

  /** Curve and Note-pill hit for edges already drawn above cards. */
  private hitSelectedEdgeBody(world: Point, camera: BoardCameraState): HitTarget | null {
    if (this.selectedEdgeIds.size === 0) return null;
    const edgePadWorld = EDGE_HIT_PX / camera.zoom;
    for (let i = this.edges.length - 1; i >= 0; i--) {
      const edge = this.edges[i]!;
      if (!this.selectedEdgeIds.has(edge.id)) continue;
      const geom = this.getEdgeGeometry(edge);
      if (!geom) continue;
      if (edge.label) {
        const pill = edgeNotePillRect(edge.label, { x: geom.labelX, y: geom.labelY }, camera.zoom);
        if (pill && pointInRect(world.x, world.y, pill, 0)) {
          return { kind: "edge", edgeId: edge.id };
        }
      }
      if (!pointInRect(world.x, world.y, geom.bounds, edgePadWorld)) continue;
      if (distanceToBezier(geom, world.x, world.y) <= edgePadWorld) {
        return { kind: "edge", edgeId: edge.id };
      }
    }
    return null;
  }

  /** Smaller nested groups win a distance tie; a clearly closer frame still wins. */
  private groupBeats(idx: number, dist: number, bestIdx: number, bestDist: number): boolean {
    if (bestIdx < 0) return true;
    if (dist < bestDist - 0.5) return true;
    if (dist > bestDist + 0.5) return false;
    return isGroupAbove(this.groups[idx]!, idx, this.groups[bestIdx]!, bestIdx);
  }

  /** Front-most group index first, so an inner frame is tested before the shell around it. */
  private groupsFrontToBack(indices: readonly number[]): number[] {
    return [...indices].sort((a, b) => {
      if (a === b) return 0;
      return isGroupAbove(this.groups[a]!, a, this.groups[b]!, b) ? -1 : 1;
    });
  }
}

export function cardHandlePositions(card: Rect, camera: BoardCameraState): Record<ResizeHandle, Point> {
  const x0 = card.x * camera.zoom + camera.x;
  const y0 = card.y * camera.zoom + camera.y;
  const x1 = (card.x + card.width) * camera.zoom + camera.x;
  const y1 = (card.y + card.height) * camera.zoom + camera.y;
  const xm = (x0 + x1) / 2;
  const ym = (y0 + y1) / 2;
  return {
    nw: { x: x0, y: y0 },
    n: { x: xm, y: y0 },
    ne: { x: x1, y: y0 },
    e: { x: x1, y: ym },
    se: { x: x1, y: y1 },
    s: { x: xm, y: y1 },
    sw: { x: x0, y: y1 },
    w: { x: x0, y: ym },
  };
}

const CORNER_HANDLE_ORDER: readonly ("nw" | "ne" | "se" | "sw")[] = ["nw", "ne", "se", "sw"];

function hitCardResizeHandle(
  screenPt: Point,
  card: Rect,
  camera: BoardCameraState,
): ResizeHandle | null {
  const handles = cardHandlePositions(card, camera);
  for (const h of CORNER_HANDLE_ORDER) {
    const pt = handles[h];
    if (
      Math.abs(screenPt.x - pt.x) <= RESIZE_HANDLE_HIT_PX
      && Math.abs(screenPt.y - pt.y) <= RESIZE_HANDLE_HIT_PX
    ) {
      return h;
    }
  }
  const x0 = card.x * camera.zoom + camera.x;
  const y0 = card.y * camera.zoom + camera.y;
  const x1 = (card.x + card.width) * camera.zoom + camera.x;
  const y1 = (card.y + card.height) * camera.zoom + camera.y;
  const tol = CARD_EDGE_RESIZE_HIT_PX;
  if (screenPt.x < x0 - tol || screenPt.x > x1 + tol || screenPt.y < y0 - tol || screenPt.y > y1 + tol) {
    return null;
  }
  const nearL = Math.abs(screenPt.x - x0) <= tol;
  const nearR = Math.abs(screenPt.x - x1) <= tol;
  const nearT = Math.abs(screenPt.y - y0) <= tol;
  const nearB = Math.abs(screenPt.y - y1) <= tol;
  if (nearT && nearL) return "nw";
  if (nearT && nearR) return "ne";
  if (nearB && nearR) return "se";
  if (nearB && nearL) return "sw";
  if (nearT) return "n";
  if (nearR) return "e";
  if (nearB) return "s";
  if (nearL) return "w";
  return null;
}

/** Screen-space band above a group's top-left. `widthScreen` is the right extent past `topLeft.x`. */
function pointInGroupTitleBand(
  screenPt: Point,
  topLeft: Point,
  widthScreen: number,
  titleAbove: number,
): boolean {
  return screenPt.x >= topLeft.x - 4
    && screenPt.x <= topLeft.x + widthScreen
    && screenPt.y >= topLeft.y - titleAbove - 4
    && screenPt.y <= topLeft.y + 4;
}

function hitGroupBorderHandle(
  screenPt: Point,
  group: Rect,
  camera: BoardCameraState,
): ResizeHandle | null {
  const x0 = group.x * camera.zoom + camera.x;
  const y0 = group.y * camera.zoom + camera.y;
  const x1 = (group.x + group.width) * camera.zoom + camera.x;
  const y1 = (group.y + group.height) * camera.zoom + camera.y;
  const tol = GROUP_BORDER_HIT_PX;
  if (screenPt.x < x0 - tol || screenPt.x > x1 + tol || screenPt.y < y0 - tol || screenPt.y > y1 + tol) {
    return null;
  }
  const nearL = Math.abs(screenPt.x - x0) <= tol;
  const nearR = Math.abs(screenPt.x - x1) <= tol;
  const nearT = Math.abs(screenPt.y - y0) <= tol;
  const nearB = Math.abs(screenPt.y - y1) <= tol;
  if (nearT && nearL) return "nw";
  if (nearT && nearR) return "ne";
  if (nearB && nearR) return "se";
  if (nearB && nearL) return "sw";
  if (nearT) return "n";
  if (nearR) return "e";
  if (nearB) return "s";
  if (nearL) return "w";
  return null;
}

export const CARD_MAX_SIZE = 10_000;

export function resizeCardRect(
  origin: Rect,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  minWidth: number,
  minHeight: number,
  keepAspectRatio = false,
): Rect {
  let { x, y, width, height } = origin;
  const right = origin.x + origin.width;
  const bottom = origin.y + origin.height;
  const maxW = Math.max(minWidth, CARD_MAX_SIZE);
  const maxH = Math.max(minHeight, CARD_MAX_SIZE);
  const clampSize = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

  if (handle.includes("e")) width = clampSize(origin.width + dx, minWidth, maxW);
  if (handle.includes("s")) height = clampSize(origin.height + dy, minHeight, maxH);
  if (handle.includes("w")) {
    width = clampSize(origin.width - dx, minWidth, maxW);
    x = right - width;
  }
  if (handle.includes("n")) {
    height = clampSize(origin.height - dy, minHeight, maxH);
    y = bottom - height;
  }

  if (keepAspectRatio && origin.width > 0 && origin.height > 0) {
    const ratio = origin.width / origin.height;
    if (handle === "n" || handle === "s") {
      const rawW = Math.round(height * ratio);
      if (rawW < minWidth) {
        width = minWidth;
        height = clampSize(Math.round(width / ratio), minHeight, maxH);
      } else if (rawW > maxW) {
        width = maxW;
        height = clampSize(Math.round(width / ratio), minHeight, maxH);
      } else {
        width = rawW;
      }
    } else {
      const rawH = Math.round(width / ratio);
      if (rawH < minHeight) {
        height = minHeight;
        width = clampSize(Math.round(height * ratio), minWidth, maxW);
      } else if (rawH > maxH) {
        height = maxH;
        width = clampSize(Math.round(height * ratio), minWidth, maxW);
      } else {
        height = rawH;
      }
    }
    if (handle.includes("w")) x = right - width;
    if (handle.includes("n")) y = bottom - height;
  }

  return {
    x: clampCameraCoordinate(x),
    y: clampCameraCoordinate(y),
    width: clampSize(width, minWidth, maxW),
    height: clampSize(height, minHeight, maxH),
  };
}

const LINK_SIDES: readonly LinkSide[] = ["top", "right", "bottom", "left"];
const CONNECTION_END_RADIUS_WORLD = 9;

function outwardEndCenter(x: number, y: number, side: LinkSide, radius: number): Point {
  return {
    x: x + (side === "right" ? radius : side === "left" ? -radius : 0),
    y: y + (side === "bottom" ? radius : side === "top" ? -radius : 0),
  };
}

function hitEdgeReconnectEnd(
  screenPt: Point,
  worldPt: Point,
  geom: BezierGeometry,
  camera: BoardCameraState,
  selected: boolean,
): "source" | "target" | null {
  if (selected) {
    const sScreen = worldToScreen(camera, { x: geom.sx, y: geom.sy });
    const tScreen = worldToScreen(camera, { x: geom.tx, y: geom.ty });
    const sDist = Math.hypot(screenPt.x - sScreen.x, screenPt.y - sScreen.y);
    const tDist = Math.hypot(screenPt.x - tScreen.x, screenPt.y - tScreen.y);
    const hitS = sDist <= EDGE_RECONNECT_HIT_PX;
    const hitT = tDist <= EDGE_RECONNECT_HIT_PX;
    if (hitS && hitT) return sDist <= tDist ? "source" : "target";
    if (hitS) return "source";
    if (hitT) return "target";
  }
  const outRadius = Math.min(30, Math.max(CONNECTION_END_RADIUS_WORLD, 7 / Math.max(camera.zoom, 0.1)));
  const sCenter = outwardEndCenter(geom.sx, geom.sy, geom.sourceSide, outRadius);
  const tCenter = outwardEndCenter(geom.tx, geom.ty, geom.targetSide, outRadius);
  const sOutDist = Math.hypot(worldPt.x - sCenter.x, worldPt.y - sCenter.y);
  const tOutDist = Math.hypot(worldPt.x - tCenter.x, worldPt.y - tCenter.y);
  const hitSOut = sOutDist <= outRadius;
  const hitTOut = tOutDist <= outRadius;
  if (hitSOut && hitTOut) return sOutDist <= tOutDist ? "source" : "target";
  if (hitSOut) return "source";
  if (hitTOut) return "target";
  return null;
}

export const GROUP_FRAME_MIN = 40;
export const GROUP_FRAME_MAX = 100_000;
export const GROUP_LABEL_PX = 13;
export const GROUP_LABEL_MIN_SCREEN_PX = 12;
/** Matches `drawGroupLabel` so measured width and painted width stay the same. */
export const GROUP_LABEL_FONT_SANS =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif';
/** World-space inset of the group name from the frame's left edge. */
export const GROUP_LABEL_LEFT_OFFSET_WORLD = 2;
/** World-space baseline offset of the group name above the frame's top edge. */
export const GROUP_LABEL_BASELINE_OFFSET_WORLD = 6;
/** Screen gap between the measured label and the ⋯ button. */
export const GROUP_MENU_GAP_PX = 6;
/** Screen size of the group ⋯ button (`size-5`). */
export const GROUP_MENU_BUTTON_PX = 20;

export interface GroupLabelScreenMetrics {
  scale: number;
  leftOffsetScreen: number;
  textWidthScreen: number;
  endOffsetScreen: number;
  /** Signed screen Y offset from `group.y` to the visual vertical center of the label. */
  centerYOffsetScreen: number;
}

/** Screen size of the group name stays at least 12px when the board is zoomed out. */
export function groupLabelScale(zoom: number): number {
  if (!Number.isFinite(zoom) || zoom <= 0) return 1;
  const natural = GROUP_LABEL_PX * zoom;
  return natural >= GROUP_LABEL_MIN_SCREEN_PX ? 1 : GROUP_LABEL_MIN_SCREEN_PX / natural;
}

/**
 * Distance from the group top up to the top of the title hit strip, before the extra 4px pad.
 * At zoom <= 1 this stays `GROUP_TITLE_HEIGHT_PX`. Above 1 it grows with the painted label.
 */
function groupTitleHitHeight(scale: number, zoom: number): number {
  return Math.max(
    GROUP_TITLE_HEIGHT_PX,
    Math.ceil((GROUP_LABEL_PX + GROUP_LABEL_BASELINE_OFFSET_WORLD) * scale * zoom) + 4,
  );
}

let labelMeasureCtx: CanvasRenderingContext2D | null | undefined;

function groupLabelMeasureContext(): CanvasRenderingContext2D | null {
  if (labelMeasureCtx !== undefined) return labelMeasureCtx;
  if (typeof document === "undefined") {
    labelMeasureCtx = null;
    return null;
  }
  labelMeasureCtx = document.createElement("canvas").getContext("2d");
  return labelMeasureCtx;
}

/** East Asian wide / fullwidth / emoji code points use 1em; everything else uses 0.62em. */
function isWideLabelCodePoint(code: number): boolean {
  if (code >= 0x1100 && code <= 0x115F) return true;
  if (code === 0x2329 || code === 0x232A) return true;
  if (code >= 0x2E80 && code <= 0xA4CF) return true;
  if (code >= 0xAC00 && code <= 0xD7A3) return true;
  if (code >= 0xF900 && code <= 0xFAFF) return true;
  if (code >= 0xFE10 && code <= 0xFE19) return true;
  if (code >= 0xFE30 && code <= 0xFE6F) return true;
  if (code >= 0xFF00 && code <= 0xFF60) return true;
  if (code >= 0xFFE0 && code <= 0xFFE6) return true;
  if (code >= 0x1F100 && code <= 0x1F1FF) return true;
  if (code >= 0x1F200 && code <= 0x1F2FF) return true;
  if (code >= 0x1F300 && code <= 0x1FAFF) return true;
  if (code >= 0x20000 && code <= 0x3FFFD) return true;
  if (code >= 0x2600 && code <= 0x27BF) return true;
  return false;
}

function fallbackGroupLabelWorldWidth(name: string, worldFontPx: number): number {
  let em = 0;
  for (const char of name) {
    const code = char.codePointAt(0) ?? 0;
    em += isWideLabelCodePoint(code) ? 1 : 0.62;
  }
  return em * worldFontPx;
}

function measureGroupLabelWorldWidth(name: string, worldFontPx: number): number {
  if (!name) return 0;
  const ctx = groupLabelMeasureContext();
  if (!ctx) return fallbackGroupLabelWorldWidth(name, worldFontPx);
  ctx.font = `500 ${worldFontPx}px ${GROUP_LABEL_FONT_SANS}`;
  const measured = ctx.measureText(name).width;
  if (!Number.isFinite(measured)) return fallbackGroupLabelWorldWidth(name, worldFontPx);
  return measured;
}

/** Matches `--quipu-font-sans` so Canvas preview and DOM inline editor resolve the same glyphs (including CJK). */
export const EDGE_NOTE_FONT_SANS =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", sans-serif';
/** Note pill on a connection, in the same world units `drawEdge` paints. */
export const EDGE_NOTE_FONT_PX = 14;
export const EDGE_NOTE_PAD_X = 8;
export const EDGE_NOTE_PAD_Y = 4;
export const EDGE_NOTE_LINE_HEIGHT = 18;
export const EDGE_NOTE_PILL_H = 22;
export const EDGE_NOTE_MAX_TEXT = 220;
export const EDGE_NOTE_MIN_ZOOM = 0.22;

function measureEdgeNoteWorldWidth(text: string, fontPx = EDGE_NOTE_FONT_PX): number {
  if (!text) return 0;
  const ctx = groupLabelMeasureContext();
  if (!ctx) return fallbackGroupLabelWorldWidth(text, fontPx);
  ctx.font = `500 ${fontPx}px ${EDGE_NOTE_FONT_SANS}`;
  const measured = ctx.measureText(text).width;
  if (!Number.isFinite(measured)) return fallbackGroupLabelWorldWidth(text, fontPx);
  return measured;
}

export interface EdgeNoteLineLayout {
  lines: string[];
  maxLineWidth: number;
}

export interface EdgeNotePillLayout {
  rect: Rect;
  lines: string[];
  lineHeight: number;
}

function isEdgeNoteBreakChar(char: string): boolean {
  return isWideLabelCodePoint(char.codePointAt(0) ?? 0);
}

/**
 * Wrap a connection label so each line fits `maxWidth`.
 * Latin words break on whitespace. CJK and oversized tokens break on code points,
 * so a single character may exceed `maxWidth` but an emoji is never split.
 */
export function wrapEdgeNoteLines(
  label: string,
  maxWidth = EDGE_NOTE_MAX_TEXT,
  fontPx = EDGE_NOTE_FONT_PX,
): EdgeNoteLineLayout {
  if (!label) return { lines: [], maxLineWidth: 0 };
  const limit = Math.max(1, maxWidth);
  const units = Array.from(label);
  const lines: string[] = [];
  let index = 0;
  while (index < units.length) {
    let end = index;
    let breakAt = -1;
    while (end < units.length) {
      const next = end + 1;
      const width = measureEdgeNoteWorldWidth(units.slice(index, next).join(""), fontPx);
      const fits = width <= limit || next === index + 1;
      if (!fits) break;
      const ch = units[end]!;
      if (/\s/u.test(ch) || isEdgeNoteBreakChar(ch)) breakAt = next;
      end = next;
      if (width > limit) break;
    }
    if (end >= units.length) {
      const line = units.slice(index).join("").trimEnd();
      if (line) lines.push(line);
      break;
    }
    if (breakAt > index) {
      let lineEnd = breakAt;
      while (lineEnd > index && /\s/u.test(units[lineEnd - 1]!)) lineEnd -= 1;
      const line = units.slice(index, lineEnd).join("");
      if (line) lines.push(line);
      const previous = index;
      index = breakAt;
      while (index < units.length && /\s/u.test(units[index]!)) index += 1;
      if (index <= previous) index = previous + 1;
      continue;
    }
    if (end <= index) {
      lines.push(units[index]!);
      index += 1;
      continue;
    }
    lines.push(units.slice(index, end).join(""));
    index = end;
  }
  let maxLineWidth = 0;
  for (const line of lines) {
    maxLineWidth = Math.max(maxLineWidth, measureEdgeNoteWorldWidth(line, fontPx));
  }
  return { lines, maxLineWidth };
}

export function layoutEdgeNotePill(label: string, center: Point, zoom: number): EdgeNotePillLayout | null {
  if (!label || zoom < EDGE_NOTE_MIN_ZOOM) return null;
  const { lines, maxLineWidth } = wrapEdgeNoteLines(label);
  if (lines.length === 0) return null;
  const width = Math.max(1, maxLineWidth) + EDGE_NOTE_PAD_X * 2;
  const height = Math.max(EDGE_NOTE_PILL_H, lines.length * EDGE_NOTE_LINE_HEIGHT + EDGE_NOTE_PAD_Y * 2);
  return {
    rect: {
      x: center.x - width / 2,
      y: center.y - height / 2,
      width,
      height,
    },
    lines,
    lineHeight: EDGE_NOTE_LINE_HEIGHT,
  };
}

export function edgeNotePillRect(label: string, center: Point, zoom: number): Rect | null {
  return layoutEdgeNotePill(label, center, zoom)?.rect ?? null;
}

function measureGroupLabelGlyphHalfHeightWorld(worldFontPx: number): number {
  const ctx = groupLabelMeasureContext();
  if (!ctx) return worldFontPx * 0.52;
  ctx.font = `500 ${worldFontPx}px ${GROUP_LABEL_FONT_SANS}`;
  ctx.textBaseline = "bottom";
  const metrics = ctx.measureText("A中");
  if (
    Number.isFinite(metrics.actualBoundingBoxAscent)
    && Number.isFinite(metrics.actualBoundingBoxDescent)
    && metrics.actualBoundingBoxAscent > 0
  ) {
    return (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
  }
  return worldFontPx * 0.52;
}

/**
 * Screen metrics for a group label, using the same font, weight, and `maxWidth`
 * clamp as `drawGroupLabel`. Headless tests fall back to a
 * Unicode width estimate because they have no canvas.
 */
export function measureGroupLabelScreenMetrics(
  name: string,
  groupWidth: number,
  zoom: number,
): GroupLabelScreenMetrics {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const scale = groupLabelScale(safeZoom);
  const worldFontPx = GROUP_LABEL_PX * scale;
  const maxWorld = Math.max(40, Number.isFinite(groupWidth) ? groupWidth : 40);
  const textWidthWorld = Math.min(measureGroupLabelWorldWidth(name, worldFontPx), maxWorld);
  const leftOffsetScreen = GROUP_LABEL_LEFT_OFFSET_WORLD * safeZoom;
  const textWidthScreen = textWidthWorld * safeZoom;
  const glyphHalfHeightWorld = measureGroupLabelGlyphHalfHeightWorld(worldFontPx);
  const centerYOffsetScreen = -(GROUP_LABEL_BASELINE_OFFSET_WORLD * scale + glyphHalfHeightWorld) * safeZoom;
  return {
    scale,
    leftOffsetScreen,
    textWidthScreen,
    endOffsetScreen: leftOffsetScreen + textWidthScreen,
    centerYOffsetScreen,
  };
}

export function resizeGroupFrame(frame: Rect, handle: ResizeHandle, dx: number, dy: number): Rect {
  let { x, y, width, height } = frame;
  if (handle.includes("e")) width += dx;
  if (handle.includes("s")) height += dy;
  if (handle.includes("w")) {
    x += dx;
    width -= dx;
  }
  if (handle.includes("n")) {
    y += dy;
    height -= dy;
  }
  if (width < GROUP_FRAME_MIN) {
    if (handle.includes("w")) x -= GROUP_FRAME_MIN - width;
    width = GROUP_FRAME_MIN;
  }
  if (height < GROUP_FRAME_MIN) {
    if (handle.includes("n")) y -= GROUP_FRAME_MIN - height;
    height = GROUP_FRAME_MIN;
  }
  const limit = 10_000_000;
  return {
    x: Math.min(limit, Math.max(-limit, x)),
    y: Math.min(limit, Math.max(-limit, y)),
    width: Math.min(GROUP_FRAME_MAX, width),
    height: Math.min(GROUP_FRAME_MAX, height),
  };
}
