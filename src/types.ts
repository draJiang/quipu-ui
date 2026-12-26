import type { ReactNode, Ref } from "react";

import type { ColorScheme, LinkArrow } from "./engine/types.js";
import type { CardColor } from "./engine/card-colors.js";
import type { LinkSide } from "./engine/card-link-zones.js";

export type { CardColor };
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

export type BoardEdit =
  | { type: "move"; id: string; x: number; y: number }
  | { type: "clone"; id: string; newId: string; x: number; y: number }
  | { type: "connect"; edge: Edge };

export interface BoardHandle {
  fit(): void;
  focusCard(id: string): void;
  zoomBy(factor: number): void;
}

export interface DocumentProps {
  content: string;
  theme?: Theme;
  resolveImage?: (src: string) => string | undefined;
  onOpenReference?: (id: string) => void;
}

export interface CardFrameProps extends Omit<DocumentProps, "content"> {
  card: Card;
  /** Override the card body without replacing focus and gesture handling. */
  children?: ReactNode;
}

export interface BoardProps extends Omit<DocumentProps, "content"> {
  scene: BoardScene;
  /** Controlled. Omitting this callback gives a browse-only board. */
  onChange?: (next: BoardScene, edit: BoardEdit) => void;
  features?: { move?: boolean; connect?: boolean; snap?: boolean; clone?: boolean; autoPan?: boolean };
  onFocusCard?: (id: string | null) => void;
  onZoomChange?: (zoom: number) => void;
  renderCard?: (card: Card) => ReactNode;
  ref?: Ref<BoardHandle>;
  className?: string;
  label?: string;
}
