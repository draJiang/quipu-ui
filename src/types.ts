import type { ReactNode, Ref } from "react";

import type { ColorScheme, LinkArrow } from "./engine/types.js";
import type { CardColor } from "./engine/card-colors.js";
import type { LinkSide } from "./engine/card-link-zones.js";

export type { CardColor, LinkArrow };
export type Theme = ColorScheme;
export type Side = LinkSide;

export interface Frame {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: CardColor;
}

export interface Card extends Frame {
  kind: "note" | "text" | "highlight" | "image" | "custom";
  title?: string;
  /** Markdown without raw HTML. */
  content?: string;
  quote?: string;
  image?: string;
  alt?: string;
  data?: unknown;
}

export interface Group extends Frame {
  name: string;
  nodeIds: readonly string[];
}

export interface Edge {
  id: string;
  source: string;
  sourceSide: Side;
  target: string;
  targetSide: Side;
  arrow: LinkArrow;
  label?: string;
  color?: CardColor;
}

export interface BoardScene {
  /** Back to front, in world coordinates. */
  cards: readonly Card[];
  groups: readonly Group[];
  edges: readonly Edge[];
}

export interface CardPositionUpdate {
  id: string;
  x: number;
  y: number;
}

export interface GroupFrameUpdate {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CardCloneItem {
  id: string;
  newId: string;
  x: number;
  y: number;
}

export interface EdgePatch {
  label?: string;
  color?: CardColor;
  arrow?: LinkArrow;
}

export type BoardEdit =
  | { type: "move"; id: string; x: number; y: number }
  | { type: "clone"; id: string; newId: string; x: number; y: number }
  | { type: "connect"; edge: Edge }
  | {
      type: "move-selection";
      cards: readonly CardPositionUpdate[];
      groups?: readonly GroupFrameUpdate[];
      settleGroups?: boolean;
    }
  | { type: "clone-cards"; items: readonly CardCloneItem[] }
  | { type: "resize-card"; id: string; x: number; y: number; width: number; height: number }
  | { type: "recolor-cards"; ids: readonly string[]; color: CardColor }
  | { type: "delete-cards"; ids: readonly string[] }
  | { type: "create-card"; card: Card }
  | { type: "update-card-content"; id: string; content: string; title?: string; height?: number }
  | { type: "update-edge"; id: string; patch: EdgePatch }
  | { type: "reconnect-edge"; id: string; source: string; sourceSide: Side; target: string; targetSide: Side }
  | { type: "delete-edges"; ids: readonly string[] }
  | { type: "create-group"; group: Group }
  | { type: "resize-group"; id: string; x: number; y: number; width: number; height: number }
  | { type: "rename-group"; id: string; name: string }
  | { type: "recolor-group"; id: string; color: CardColor }
  | { type: "ungroup"; ids: readonly string[] }
  | {
      type: "delete-selection";
      cardIds?: readonly string[];
      edgeIds?: readonly string[];
      groupIds?: readonly string[];
    };

export type BoardCreationTool = "select" | "text";

export interface BoardFeatures {
  move?: boolean;
  connect?: boolean;
  snap?: boolean;
  clone?: boolean;
  autoPan?: boolean;
  resize?: boolean;
  groups?: boolean;
  editEdges?: boolean;
  editText?: boolean;
  createText?: boolean;
  delete?: boolean;
  recolor?: boolean;
  marquee?: boolean;
  contextMenu?: boolean;
}

export interface BoardViewport {
  /** Visible world rectangle. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** World coordinates at the center of the viewport. */
  center: { x: number; y: number };
  /** Current camera zoom factor. */
  zoom: number;
}

export interface BoardFocusOptions {
  /**
   * Smoothly animate camera transitions using cubic ease-out (`220–360ms`,
   * honoring `prefers-reduced-motion`). Defaults to `true`.
   */
  animate?: boolean;
  /** Explicit camera animation duration in milliseconds when `animate` is not `false`. */
  animateMs?: number;
  /**
   * Camera framing strategy:
   * - `"fit"`: frame the card via `fitWorldBounds` (default).
   * - `"center"`: keep current zoom (zooming out only if the card overflows `margin`) and center the card.
   * - `"reveal"`: keep the camera still if the card is already fully visible within `margin`; otherwise center smoothly.
   */
  mode?: "fit" | "center" | "reveal";
  /** Screen-pixel margin for `"center"` / `"reveal"` framing (default: `32`). */
  margin?: number;
  /** Play a subtle card entrance transition (e.g. when newly inserted via Mention). */
  enter?: boolean;
}

export interface BoardHandle {
  fit(options?: { animate?: boolean; animateMs?: number }): void;
  focusCard(id: string, options?: BoardFocusOptions): void;
  /** Select a card (including one added in the same tick) without moving the camera. */
  selectCard(id: string, options?: { enter?: boolean }): void;
  /** Return the visible world rectangle, center, and zoom, or null before layout. */
  getViewport(): BoardViewport | null;
  zoomBy(factor: number): void;
  /** Create a new text card at the viewport center (or a specified world point) and enter inline editing. */
  createTextCard(atWorld?: { x: number; y: number }): void;
}

export interface DocumentProps {
  content: string;
  theme?: Theme;
  resolveImage?: (src: string) => string | undefined;
  onOpenReference?: (id: string) => void;
  collapseStore?: import("./editor/bullet-collapse-store.js").BulletCollapseStore;
  onRendered?: () => void;
}

export interface CardFrameProps extends Omit<DocumentProps, "content"> {
  card: Card;
  frameRef?: Ref<HTMLElement>;
  /** Override the card body without replacing focus and gesture handling. */
  children?: ReactNode;
}

export interface BoardProps extends Omit<DocumentProps, "content" | "onRendered"> {
  scene: BoardScene;
  /** Controlled. Omitting this callback gives a browse-only board. */
  onChange?: (next: BoardScene, edit: BoardEdit) => void;
  features?: BoardFeatures;
  /** Optional creation tool mode (e.g. "select" | "text") synced with a host toolbar. */
  creationTool?: BoardCreationTool;
  onCreationToolChange?: (tool: BoardCreationTool) => void;
  onFocusCard?: (id: string | null) => void;
  onZoomChange?: (zoom: number) => void;
  renderCard?: (card: Card) => ReactNode;
  ref?: Ref<BoardHandle>;
  className?: string;
  label?: string;
}
