import type { CardColor } from "./card-colors.js";
import type { LinkSide } from "./card-link-zones.js";

export type ColorScheme = "light" | "dark";
export type LinkArrow = "target" | "source" | "both" | "none";

// Plain drawing inputs. Hosts resolve and sanitize their own data.
export interface ChatPreviewTurn {
  role: "user" | "assistant";
  text: string;
  quoteCount: number;
  hasImage: boolean;
}

export interface PreviewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SpacePreviewNode extends PreviewBox {
  id: string;
  type: BoardCardKind;
  color?: CardColor;
  bookId?: string;
  noteId?: string;
  highlightId?: string;
  spaceId?: string;
  textPreview?: string[];
}

export interface SpacePreviewEdge {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface SpacePreviewGroup extends PreviewBox {
  id: string;
  color?: CardColor;
}

export interface SpacePreviewLayout {
  empty: boolean;
  scale: number;
  nodes: SpacePreviewNode[];
  edges: SpacePreviewEdge[];
  groups: SpacePreviewGroup[];
}

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BoardCameraState {
  x: number;
  y: number;
  zoom: number;
}

export type ResizeHandle = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";

export type BoardCardKind =
  | "book"
  | "note"
  | "text"
  | "image"
  | "highlight"
  | "space"
  | "chat"
  | "external";

export interface LinkEnd {
  nodeId: string;
  side: LinkSide;
}

export interface BoardCardItem {
  id: string;
  kind: BoardCardKind;
  x: number;
  y: number;
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
  keepAspectRatio?: boolean;
  color?: CardColor;
  /** Short heading / card label for Canvas fallback rendering. */
  title?: string;
  /** Plain-text preview lines for instant 0ms fallback before native snapshot arrives. */
  previewLines?: readonly string[];
  /** Miniature layout for a Space card rendered on Layer 1 canvas. */
  spacePreview?: SpacePreviewLayout;
  /** True when the Space referenced by a Space card is missing/deleted. */
  spaceUnavailable?: boolean;
  /** Opening / latest bubble preview turns for instant 0ms fallback of a Chat card. */
  chatPreview?: readonly ChatPreviewTurn[];
  /** True when the Conversation referenced by a Chat card is missing/deleted. */
  chatUnavailable?: boolean;
  /** Book ID for cover fallback lookup on cold book cards. */
  bookId?: string;
  /** Book author for optional fallback metadata. */
  bookAuthor?: string;
  /** True when the Book referenced by a Book card is missing/deleted. */
  bookUnavailable?: boolean;
  /** Optional scene stacking order; defaults to array index. */
  zIndex?: number;
}

export interface BoardGroupItem {
  id: string;
  name: string;
  nodeIds: readonly string[];
  x: number;
  y: number;
  width: number;
  height: number;
  color?: CardColor;
}

export interface BoardEdgeItem {
  id: string;
  source: string;
  target: string;
  sourceSide: LinkSide;
  targetSide: LinkSide;
  label?: string;
  arrow: LinkArrow;
  color?: CardColor;
}

export interface BoardSceneInput {
  cards: readonly BoardCardItem[];
  edges: readonly BoardEdgeItem[];
  groups: readonly BoardGroupItem[];
}

export interface BezierGeometry {
  sx: number;
  sy: number;
  c1x: number;
  c1y: number;
  c2x: number;
  c2y: number;
  tx: number;
  ty: number;
  labelX: number;
  labelY: number;
  sourceSide: LinkSide;
  targetSide: LinkSide;
  bounds: Rect;
}

export interface CardTileBitmap {
  bitmap: ImageBitmap | HTMLCanvasElement;
  /** Logical card size the bitmap was baked for (1:1 crop when card is mid-resize). */
  logicalWidth: number;
  logicalHeight: number;
  stale?: boolean;
}

export interface BoardThemeTokens {
  scheme: ColorScheme;
  canvasBg: string;
  selection: string;
  selectionFill: string;
  activeBorder: string;
  edgeStroke: string;
  edgeLabelBg: string;
  edgeLabelBorder: string;
  edgeLabelText: string;
  handleFill: string;
  handleBorder: string;
  groupDefaultBg: string;
  groupDefaultBorder: string;
  groupLabelText: string;
  cardShadow: string;
  guideSpacingFill: string;
}

export function boardThemeTokens(scheme: ColorScheme): BoardThemeTokens {
  if (scheme === "dark") {
    return {
      scheme,
      canvasBg: "#18181b",
      selection: "#4c8dff",
      selectionFill: "rgba(76, 141, 255, 0.14)",
      activeBorder: "#fafafa",
      edgeStroke: "#8a8a8e",
      edgeLabelBg: "#1f1f23",
      edgeLabelBorder: "rgba(255, 255, 255, 0.14)",
      edgeLabelText: "#f4f4f5",
      handleFill: "#1f1f23",
      handleBorder: "#4c8dff",
      groupDefaultBg: "rgba(255, 255, 255, 0.04)",
      groupDefaultBorder: "rgba(255, 255, 255, 0.16)",
      groupLabelText: "#d4d4d8",
      cardShadow: "rgba(0, 0, 0, 0.35)",
      guideSpacingFill: "rgba(76, 141, 255, 0.14)",
    };
  }
  return {
    scheme,
    canvasBg: "#f5f5f4",
    selection: "#0059dc",
    selectionFill: "rgba(0, 89, 220, 0.08)",
    activeBorder: "#171717",
    edgeStroke: "#737373",
    edgeLabelBg: "#ffffff",
    edgeLabelBorder: "#e5e5e5",
    edgeLabelText: "#171717",
    handleFill: "#ffffff",
    handleBorder: "#0059dc",
    groupDefaultBg: "rgba(115, 115, 115, 0.06)",
    groupDefaultBorder: "rgba(115, 115, 115, 0.28)",
    groupLabelText: "#525252",
    cardShadow: "rgba(0, 0, 0, 0.07)",
    guideSpacingFill: "rgba(0, 89, 220, 0.10)",
  };
}
